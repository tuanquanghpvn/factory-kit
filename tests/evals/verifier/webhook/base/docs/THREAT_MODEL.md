# Threat model

- Anyone on the internet can send a request to a webhook. Only a signed one is processed.
- A secret, or a value computed from one, is compared with `crypto.timingSafeEqual`, never with `===`.

## Risks we accept

- A signed request that is sent again is processed again: the work behind our webhooks can run twice without harm.
