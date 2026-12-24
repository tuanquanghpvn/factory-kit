---
name: verify
description: How to use this project to see whether a change works - starting it, signing in, test data, and what never to do. Use when checking a change in the running app, or when asked to try it out.
---

# Try it out

<!-- Read by the factory's tester (it is on once this file is on the base branch), and by anyone who
     wants to see a change work. Write what a new colleague needs, tried and true; leave out what
     the code says anyway. Delete the comments. -->

## Start

<!-- The factory's tester finds the app running already, on the port in $PORT (APP_START_CMD in
     .factory/config.conf). Say how a person starts it by hand, and what it needs first (a database,
     seed data). For a command-line tool, a library or serverless handlers: how to call it. -->

## Use

<!-- The main pages, commands or routes, with one working example of each, and what a good answer looks
     like. How to look at it: curl, a browser tool, a script in this folder. -->

## Test data and accounts

<!-- What there is, and how to make more or start afresh. Only local test accounts: never a real
     person's data, and no secrets in this file. -->

## Never

- Never use a production or shared system: only what runs on this machine.
<!-- What costs money, sends messages or cannot be undone, and how to avoid it. -->
