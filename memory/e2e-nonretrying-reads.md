---
name: e2e-nonretrying-reads
description: expect(await locator.evaluateAll()) does not wait for render; openGallery returns before media data arrives
type: project
applies-to: apps/e2e/**
---

`openGallery` waits for the gallery shell only. A one-time read such as `expect(await sections()).toEqual(...)` right after it saw an empty list in CI while passing locally (2026-12-05, #233).

**Why:** `evaluateAll`, `count` and `allTextContents` do not retry.

**How to apply:** use `expect.poll` or a web-first assertion for DOM state, and take a snapshot only after asserting the expected element count. Reviewers treat a non-retrying read as blocking. Related: [[e2e-dropdown-reopen]].

Seen again: 2026-12-28, files-ui-polish (a parent read right after `mouse.up()` proved nothing), staging-panel-layout (bounding box reads after the sheet's slide-in).
