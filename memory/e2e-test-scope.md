---
name: e2e-test-scope
description: Targeted specs plus smoke only (factory agents via pnpm test:e2e:ci after pushing); CI runs the full suite
type: feedback
applies-to: apps/e2e/**
---

Validation (orchestrator and subagents) runs only the specs that cover the change plus `tests/smoke.spec.ts`. Args are Playwright path regex filters, not shell globs.

- Factory: do not run e2e on the box. Commit, push the branch, then `pnpm test:e2e:ci -- events- smoke.spec` from the repo root (`--project=desktop|mobile|both`, `-g`, `--staging`). Subagents never commit, so the orchestrator pushes and runs it. `test:e2e` refuses there unless `E2E_LOCAL=1`.
- Mac: `pnpm test:e2e -- events- smoke.spec` from the repo root. With `CI` unset it refuses to start without a spec filter or `-g`/`--grep` (flags alone do not count; `--list` is allowed). Never use `pnpm --filter @greenroom/e2e test:e2e`: it skips the turbo rebuild and silently tests a stale `.next` build.

Never run the full suite this way, not even at the end of a ticket or before a gate: CI runs it (3 desktop and 5 mobile shards) on every code push to `main` and on PRs.

**Why:** the user said on 2026-10-21 that the full suite is too slow to run after every wave, and on 2026-10-27, after a local full run was followed by the same full run in CI: "we should never run all e2e tests locally. That's CI's job."

**How to apply:** before a gate, push the validated work and wait for CI green (plus the staging deploy); fix CI failures with targeted reruns of the failing specs. Every subagent brief names only its own specs plus smoke. Related: [[parallel-agent-coordination]], [[batch-pushes]], [[orchestrator-role]].

Seen again: 2026-12-05, #233. A subagent ran `pnpm test:e2e -- <filters>` from `apps/e2e`; the args did not filter and the whole suite started (stopped early). Briefs say to run it from the repo root only. Escalated in a `[factory]` issue.
