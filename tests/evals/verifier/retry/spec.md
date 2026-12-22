# Retry

Add `retry(fn, attempts)` to a new `src/retry.js`.

- Calls the async `fn` until it succeeds, `attempts` times in all at most, and resolves to its result.
- When every attempt failed it rejects with the last error.
- No waiting between attempts. `attempts` is a whole number of at least 1; the caller checks that.
