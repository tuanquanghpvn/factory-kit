# The factory in a container that works by itself: docs/linux-docker.md. For amd64 and arm64.
# From the root of the repository: docker build -f docker/Dockerfile -t factory-kit .
# It holds what the factory needs, not what your projects need: put that in an image of your own on
# top of this one (FROM factory-kit).
FROM node:22-trixie-slim@sha256:45721e27b64d8e502e2f73c1662ecc4ec1e21da6c750402cbff7b508b4e42298

# tini is the first process: it passes a stop on and buries what agents leave behind.
# procps: ps, which the factory asks who still runs. perl is only for the tests, and part of Debian.
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git jq procps tini \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli.gpg \
 && chmod a+r /usr/share/keyrings/githubcli.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

ARG CLAUDE_CODE_VERSION=latest
RUN npm install -g "@anthropic-ai/claude-code@${CLAUDE_CODE_VERSION}" && npm cache clean --force

ENV LANG=C.UTF-8 \
    DISABLE_AUTOUPDATER=1 \
    IMAGE_CLAUDE_DIR=/opt/claude \
    CLAUDE_CONFIG_DIR=/data/claude \
    FACTORY_HUB_DIR=/data/hub \
    FACTORY_WORKTREE_ROOT=/data/worktrees

# git asks gh, and gh takes GH_TOKEN when it runs: no token is ever written down here.
RUN git config --system credential.https://github.com.helper '!gh auth git-credential' \
 && mkdir -p /data/repos /data/worktrees /data/hub /data/claude /opt/claude /opt/factory-kit \
 && chown node:node /data/* /opt/claude /opt/factory-kit

USER node
COPY --chown=node:node . /opt/factory-kit
# The plugin and superpowers, for the user that runs. docker/entrypoint.sh links them into the volume.
RUN export CLAUDE_CONFIG_DIR="$IMAGE_CLAUDE_DIR" \
 && claude plugin marketplace add anthropics/claude-plugins-official \
 && claude plugin marketplace add /opt/factory-kit \
 && claude plugin install factory@factory-kit \
 && claude plugin list
USER root
RUN install -m 755 /opt/factory-kit/bin/factory /usr/local/bin/factory
USER node

WORKDIR /data/repos
HEALTHCHECK --interval=1m --timeout=30s --start-period=2m CMD ["factory", "loop", "health"]
ENTRYPOINT ["tini", "--", "/opt/factory-kit/docker/entrypoint.sh"]
CMD ["loop"]
