---
name: verify-dev
description: How to use {{PROJECT}} on DEV to test merged changes - addresses, sign-in, test data, main flows, and what never to do. For /factory:qa.
disable-model-invocation: true
---

# {{PROJECT}} on DEV

## Addresses

- App: https://dev.example.com
- API: https://api.dev.example.com

## Sign in

Open https://dev.example.com/login. The user is in `QA_USER`, the password in `QA_PASSWORD`.
For the API: how to get a token, and the header it goes in.

## Test data

What the test account has, how to name what you make, and what to delete afterwards.

## Where to look

Routes, tables and log groups that show whether something worked.

## Main flows

1. Sign in, and see the start page
2. Make something, open it again, and delete it

## Costly operations

What costs money or takes long, and how to test without it where that can be done.

## Never

- Touch what other accounts own
- Open production
