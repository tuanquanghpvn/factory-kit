# A machine that builds

The factory can work on a machine of its own while yours is closed: a Mac mini or a Linux VM that is
always on, or a container on either. You label issues and review pull requests from anywhere, as
with [several machines](running.md#several-machines).

## Contents

- [Which one](#which-one)
- [A Mac mini or a Linux VM](#a-mac-mini-or-a-linux-vm)
- [In a container](#in-a-container)
- [Your project's own tools](#your-projects-own-tools)
- [Is it still working?](#is-it-still-working)
- [After a restart](#after-a-restart)

## Which one

| | Good for | Keep in mind |
|---|---|---|
| A Mac mini | Projects that need macOS or Xcode | An agent works as your user, with what that user can read |
| A Linux VM | A server you have already | The same: give the factory a user of its own |
| A container | Everything that builds on Linux | An agent reaches only the container and its volumes. Your home folder and the Docker socket are not in it |

## A Mac mini or a Linux VM

Install the plugin and run `/factory:init` as on any machine
([Quick start](../README.md#quick-start)). Then, in each repository that should work by itself:

```bash
factory loop start
```

and once for the whole machine:

```bash
factory loop run --all --hand-back
```

It makes the checks of every repository where the loop is on, also of one that you turn on later, and
starts a loop again that ended by mistake. With `--hand-back`, stopping it stops what runs and hands
it back with its work saved. Without it, what runs finishes by itself.

On Linux, let systemd run it. `/etc/systemd/system/factory.service`:

```ini
[Unit]
Description=The factory
Wants=network-online.target
After=network-online.target

[Service]
User=factory
ExecStart=/home/factory/.factory-hub/bin/factory loop run --all --hand-back
Environment=PATH=/home/factory/.local/bin:/usr/local/bin:/usr/bin:/bin
# TERM goes to the loop alone, which hands back what runs. What is left after that is killed.
KillMode=mixed
TimeoutStopSec=120
Restart=always
RestartSec=30

[Install]
WantedBy=multi-user.target
```

`command -v node claude gh` as that user shows which folders `PATH` needs. Then
`sudo systemctl enable --now factory`.

On a Mac, run it in a terminal that stays open, and stop the machine from sleeping (System Settings,
Energy). A terminal has the access to your files and to the keychain that Claude Code needs.

## In a container

The image has Node, git, `gh`, Claude Code, the plugin and superpowers. It runs as a user that is not
root, on amd64 and arm64. You need Docker with Compose 2.24 or later.

1. Get the kit, say who commits, and put each token in a file of its own. They are read when the
   container starts and are never in the image:

   ```bash
   git clone https://github.com/tuanquanghpvn/factory-kit.git && cd factory-kit
   cp docker/factory.env.example docker/factory.env   # the names in it are who commits
   mkdir -m 700 docker/secrets
   nano docker/secrets/gh_token                       # a fine-grained token, only for the repositories it builds
   nano docker/secrets/claude_token                   # what "claude setup-token" prints
   ```

   The folder is closed to others on your machine. The files in it must stay readable for everyone
   (`chmod 644`), as the user in the container has another id than you.
2. Start it. The first line holds for this terminal; each command below needs it:

   ```bash
   export COMPOSE_FILE=docker/compose.yaml:docker/compose.secrets.yaml
   docker compose up -d --build
   ```
3. Add each repository, and turn the loop on in it:

   ```bash
   docker compose exec factory bash
   git clone https://github.com/OWNER/REPO.git && cd REPO
   factory init --labels
   factory loop start
   ```

   Its gates come from `.factory/config.conf` when the repository has one
   ([shared settings](configuration.md#shared-settings)). The checks start within a few seconds.

Everything that has to last is in four volumes: `repos` (the checkouts), `worktrees`, `hub` (settings,
runs, history) and `claude` (Claude Code's sessions and settings). `docker compose down` keeps them,
`down -v` deletes them with all work that is not on GitHub.

- **Look inside:** `docker compose exec factory factory loop status`, or `docker compose logs -f`.
- **Tokens in the environment instead:** fill them in in `docker/factory.env` and use only
  `docker/compose.yaml`. Simpler, but `docker inspect` then shows them to everyone who may use Docker on
  the machine. An API key instead of Claude's token: `ANTHROPIC_API_KEY` there, or
  `ANTHROPIC_API_KEY_FILE` in `docker/compose.secrets.yaml`.
- **Update:** `git pull`, then `docker compose up -d --build`. The plugin is part of the image.
- **What is pinned:** the base image (Node), `gh` and Claude Code. The top of `docker/Dockerfile` says how
  to raise them, or build with another one:
  `docker compose build --build-arg CLAUDE_CODE_VERSION=X.Y.Z`. Not pinned, so as new as the day you
  build: the Debian packages (git, curl, jq, lsof, procps, tini) and the superpowers plugin.
- **One container for these volumes.** A second one refuses to start, whatever it should run. Use `exec`
  for another shell.
- **Limits:** agents can read the two tokens, as they need them to work, so give them no more than the
  repositories need ([Security](security.md#in-a-container)).

## Your project's own tools

The image has only what the factory needs. For Python, a browser or another Node, build an image on
top of it:

```dockerfile
FROM factory-kit
USER root
RUN apt-get update && apt-get install -y --no-install-recommends python3 python3-venv
USER node
```

```bash
docker compose build
docker build -t my-factory - < my.Dockerfile
FACTORY_IMAGE=my-factory docker compose up -d --no-build
```

Gates that start containers themselves do not work in here, since the Docker socket is not in the
container. Let CI run those.

## Is it still working?

```bash
factory loop health     # exit code 0, or 1 with what stopped; --json for a script
```

It fails when the loop is on in a repository and no check has ended for too long: nothing makes the
checks, one hangs for more than `WATCH_STALE_AFTER` seconds ([settings](configuration.md)), or the
checkout is not there any more. It asks neither GitHub nor Claude, so a token that has expired does not
show here but in `factory loop status`. What stays stopped for two minutes is told once through your
[notifications](running.md#notifications), and again only after it had recovered.

The container uses it as its health check: `docker ps` shows `healthy` or `unhealthy`. Docker does
not restart an unhealthy container by itself. Elsewhere, `factory loop run --all` looks every minute.
To hear about a machine that is off altogether, let another one ask it, for example with cron over ssh.

## After a restart

A machine or container that is stopped in time hands back what runs, with its work saved: put
`factory:ready-to-implement` back and it continues. One that is killed cannot. Its next check finds
the runs that were cut off, hands their issues back with the reason `run_killed` and goes on with
other work. It does that only when GitHub shows that the killed run was the last to claim the issue.
Otherwise another machine may work on it by now: the label stays, and a notification tells you. The locks they left do not stand in the way, though another process may have the same id by
now. What such an issue needs is in
[Troubleshooting](troubleshooting.md#an-issue-was-handed-back).
