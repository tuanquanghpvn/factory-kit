## Software factory

This repository is built with [factory-kit](https://github.com/tuanquanghpvn/factory-kit):
`/factory:new` turns a sentence into an approved spec, plan and task contracts, and the
factory builds each task into a draft pull request after its gates, a proof that the new
tests fail without the change, and an independent verifier. A human merges.

- **Shared settings:** `.factory/config.conf` (gates, test layout, limits). The factory's
  agents never change `.factory/**`; a person does, in a normal pull request.
- **Plans:** `docs/plans/*.md` hold the task contracts (`factory plan validate`). Status is
  on the GitHub issues and pull requests, never in the plans.
- **Gates:** `factory gates full` runs the same checks as the factory, on your checkout.
