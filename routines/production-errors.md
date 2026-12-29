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

Look only at the production environment: an error that only development or staging has is not one of these. Group the
errors by cause, and take those that are new or that happen most. Find the code each one comes from, and what a user
was doing. Leave out what is caused by an outage elsewhere, by a bot, or by a release that is no longer in use.

Evidence is the link to each error in the error tracker, as the tool gave it, then the environment, the error, the top of
the stack, the release, how often, how many users, and since when. For an error that only the logs have: the name of the log,
the search and the time, so that a person finds it again. Never the email or IP address, the name or the id of a person, a
token or a payload.
