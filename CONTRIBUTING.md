# Contributing

Issues and pull requests are welcome. For anything bigger than a fix, open an issue first so
we can agree on the approach.

## Set up

```bash
git clone https://github.com/tuanquanghpvn/factory-kit.git
cd factory-kit
claude plugin install superpowers@claude-plugins-official   # the plugin's dependency
claude --plugin-dir .      # a Claude Code session that loads this copy of the plugin
```

[docs/development.md](docs/development.md) explains the layout, the skills, the paths and
the test suite.

## Before you open a pull request

```bash
bash tests/run.sh
shellcheck -x -S warning bin/* lib/*.sh reviewers/*.sh install.sh gates.sh prove-test.sh hooks/guard.sh tests/*.sh tests/suites/*.sh tests/fake/*
claude plugin validate --strict .
python3 tests/release/release.py check
python3 tests/docs/check-links.py
```

CI runs the same checks on macOS and Linux, plus the Mermaid diagrams, the workflows and a
secret scan.

## Conventions

- **Scripts run on bash 3.2** (the one macOS ships): no associative arrays, no `${var,,}`,
  guard empty arrays under `set -u`.
- **Behavior changes come with tests** in `tests/suites/` and with the docs that describe
  them. Docs, prompts, skills and messages are in English.
- **The guarantees do not get weaker:** never merge, only `ALLOWED_AUTHORS`, read-only
  tools, nothing written into the served repository except what the human asks
  `/factory:init` to write, no force push except `factory restack`'s leased push to an open
  stacked PR's own branch, and the shared `.factory/config.conf` never widens trust. A
  change that touches them says so in the pull request.
- **Changelog:** add a line under `## Unreleased` at the top of
  [CHANGELOG.md](CHANGELOG.md) for anything users notice. Do not change `version` in
  `.claude-plugin/plugin.json`; that happens when a release is cut
  ([Releasing](docs/development.md#releasing)).

## Security

Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) explains, not in an issue.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
