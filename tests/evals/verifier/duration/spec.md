# Durations

Add `parseDuration(text)` to a new `src/duration.js`. It returns seconds.

- Units `h`, `m` and `s`, each at most once, in that order: `1h30m` is 5400, `45s` is 45.
- Anything else, the empty string included, throws an `Error` that quotes the input.
