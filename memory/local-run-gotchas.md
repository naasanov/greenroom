---
name: local-run-gotchas
description: Factory e2e runs in Actions via pnpm test:e2e:ci; local run traps (midnight, orphaned servers, E2E_LOCAL on the factory); `pnpm format` rewrites files
type: project
applies-to: apps/e2e/**
---

On the factory, e2e runs in GitHub Actions: commit, push, `pnpm test:e2e:ci -- <filters>` (see [[e2e-test-scope]]). That covers WebKit and does not load the box.

- A full `pnpm test:e2e` run (about 18 min) that crosses local midnight fails ~30 calendar, agenda, and event drawer specs, because seeds and the app compute "today" at different moments. Rerun the failed files before treating them as regressions.
- `pnpm format` (and `pnpm format --check`) runs prettier in write mode across the repo and reformats unrelated files. Revert anything outside the task's scope before committing.
- Never wrap `pnpm test:e2e` in `timeout` or kill it from outside: the next-server and API it started stay on ports 3100/4100, and the harness then tests whatever answers there. Check `ss -ltnp | grep -E ':(3100|4100)'` (Mac: `lsof -i tcp:3100`) before a run and stop only processes you started.

**Why:** each of these costs a debugging detour.

**How to apply:** check `git status` after running format. The notes below matter only for a factory run forced with `E2E_LOCAL=1`:

- Playwright WebKit dies at launch with a Bus error (exit 135), so only `--project=desktop` works.
- CPU steal and load make page loads take 35s or more: drawers, deep links and OAuth resume specs time out locally and pass in Actions. Do not edit the shared config for it.
- Chromium headless shell build 1248 segfaults at launch (exit 139); point `PLAYWRIGHT_BROWSERS_PATH` at a directory whose `*-1248` entries symlink to the `*-1234` builds in `~/.cache/ms-playwright`.
- If the system Postgres is down, a dev-owned cluster works: `initdb -U greenroom -D ~/pgdata-dev`, `/usr/lib/postgresql/17/bin/pg_ctl -D ~/pgdata-dev -o "-k /tmp -p 5432" start`, create `greenroom` and `greenroom_test`.
- Memory is tight next to other sessions: run build, typecheck and lint one at a time.
