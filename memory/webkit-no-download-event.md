---
name: webkit-no-download-event
description: Playwright WebKit (the mobile project) never emits a download event for an attachment anchor click, even a synchronous one; assert downloads on Chromium only
type: project
applies-to: apps/e2e/**, apps/web/src/components/files/**, apps/web/src/components/media/**
---
A spec that waits on `page.waitForEvent("download")` times out on the mobile (WebKit) project while passing on desktop. A diagnostic run on 2026-11-30 (#205) showed a plain synchronous anchor click to a `Content-Disposition: attachment` URL gives 1 download event on Chromium and 0 on WebKit, with or without an awaited `fetch` before the click, so it is a Playwright WebKit limit and not a regression in the code under test.
**Why:** it cost a CI round and a diagnostic commit before the cause was clear.
**How to apply:** guard download-event assertions with `test.skip(browserName !== "chromium", ...)` and cover the WebKit side through the other signals (request counts, toast, URL unchanged). Do not rewrite download code to chase the failure. Related: [[webkit-route-interception]], [[local-run-gotchas]].
