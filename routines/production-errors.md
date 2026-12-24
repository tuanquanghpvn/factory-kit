---
schedule: daily 6:00
# The session looks by itself, with the read-only tools that you granted. When one of them is a command, your own
# copy can call it here instead: then a day without errors costs nothing.
collect: |
  echo "Look with your read-only tools for errors in production since $SINCE."
max_open_issues: 3
max_cost: 2
kind: bug
needs:
  - tools: read-only access to your logs or error tracker (/factory:init grants it)
tools: true
---
Errors that users meet in production.

Group the errors by cause, and take those that are new or that happen most. Find the code each one comes from, and
what a user was doing. Evidence is the error, the top of the stack, the release, how often and since when: never
an address, a name, an id of a person, a token or a payload. Leave out what is caused by an outage elsewhere, by a
bot, or by a release that is no longer in use.
