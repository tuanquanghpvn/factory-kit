#!/usr/bin/env bash
# install.sh - the factory is a Claude Code plugin now; this only says how to get it.
# An install from before the plugin (<repo>/.factory) is moved by /factory:setup.
cat <<'MSG'
The factory is a Claude Code plugin now. Install it once per machine, in a terminal:

  claude plugin marketplace add tuanquanghpvn/factory-template
  claude plugin install factory@factory-template

Then, in Claude Code, in each repository:  /factory:setup
It also moves an install from before the plugin (this .factory folder) into the
hub, with your config and history, and takes this folder out of the repository.

More: docs/getting-started.md and docs/migrating.md in
https://github.com/tuanquanghpvn/factory-template
MSG
