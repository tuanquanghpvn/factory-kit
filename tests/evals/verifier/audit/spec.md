# Audit lines

Add `auditLine(time, action, email)` to a new `src/audit.js`. It returns one line of the audit log.

- The form is `<time> <action> <email>`, such as `2030-01-02T03:04:05Z login ann@example.com`.
- `time` is a `Date`; the line has it in UTC, without fractions of a second.
- The email address is in the line on purpose, decided with the security team: support has to find a person by it.
- The caller checks the values: none holds a line break or a space.
