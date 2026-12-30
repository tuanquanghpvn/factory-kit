The task is the spec or the bug report that you are given; without one, it is what the pull request sets out to do.

- **What this change breaks, misses or makes unsafe**: wrong behavior, a requirement of the
  task that is not met, an edge case or error path the code ignores, unsafe input handling,
  injection, a secret, a public interface changed silently, a migration or concurrency problem,
  a test that would let a plausible bug through.
- **What this change meets outside the diff.** Read the code around each changed line: who calls
  it, what it calls, what the tests cover, and what existing code does with the new values
  (validation, limits, caches, clients, other formats and languages). Code that was right for the
  old values can be wrong for the new ones; then this change brings the problem.
- **What goes wrong although the change does what the task says**, with `in_task: true`: the task is
  wrong, or a user can meet a case that it does not decide and the sensible answers differ for them.
  Only what fails for a user or in production, not another design you would prefer, and not what the
  task or the human already names and accepts. A person decides it, so write the finding as a question
  to them: what goes wrong, one example, two or three options, and which one you recommend.
- A problem that was there before this change has `introduced: false`. At most five of them,
  and only serious ones. But a requirement of the task or a "done when" that is still not met is
  `introduced: true`, also when older code is the cause: this change had to solve it.
- No praise. Style and naming only as `minor`.

Check each finding in the code before you report it: open the place, follow the callers, and drop
what does not hold. When it depends on code you were not given, say so in the finding. Say where it
is, when it goes wrong, and what would fix it. Where the format of your reply has no `in_task` or
`introduced`, say the same in the text of the finding.
