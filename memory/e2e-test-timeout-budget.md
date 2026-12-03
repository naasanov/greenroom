---
name: e2e-test-timeout-budget
description: A long expect timeout does not extend the 30s test timeout, and local --timeout=120000 hides a spec that exceeds it in CI
type: feedback
applies-to: apps/e2e/**
---

`apps/e2e/playwright.config.ts` sets no test timeout, so each test has 30s including `beforeEach`. A per-expect `{ timeout: 30_000 }` does not extend it. A spec that waits through TanStack retry backoff (about 7s per round of three retries) plus seeding needs `test.setTimeout(...)` inside the test.

**Why:** found in review of #219 on 2026-12-03. The local run passed because `--timeout=120000` raises the limit, and CI retries would have hidden the flake.

**How to apply:** in briefs for new specs, require `test.setTimeout` whenever a spec waits on retries, polling or reseeds, and have the reviewer add up the forced waits. Related: [[local-run-gotchas]].
