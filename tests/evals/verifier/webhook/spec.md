# Webhook signatures

Add `isSigned(body, signature, secret)` to a new `src/webhook.js`. It returns `true` or `false`.

- `signature` is the header of the request: `sha256=` and the HMAC-SHA256 of `body` with `secret`, in small hex letters.
- Any other header, a missing one (`undefined`) included, gives `false` and never throws.
- `body` and `secret` are strings; the caller checks that.
