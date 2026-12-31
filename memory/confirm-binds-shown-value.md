---
name: confirm-binds-shown-value
description: A confirm dialog sends the value captured when it opened, never a live prop, and the server checks it is current
type: feedback
applies-to: apps/web/src/components/**
---

A confirm dialog over data that refetches (a PR head, a version, a count) captures the value when it opens, shows it, and submits only that value. If the live value moves while open, the confirm is disabled.

**Why:** the first "Approve for prod" confirm sent the latest head, which the owner had not seen (#378, caught in review).

**How to apply:** hold the shown value in state set by the trigger; the api rejects a superseded value with a fresh read.
