# @greenroom/e2e

Playwright tests against built servers: API on 4100, web on 3100, `greenroom_test` DB, `INTEGRATIONS_MODE=fake`.
Projects: `desktop` (Chromium 1280x800) and `mobile` (iPhone 15, WebKit).
Each worker starts its own API + web servers (`src/servers.ts`) on ports 4100+N / 3100+N and uses DB `greenroom_test` (N=0) or `greenroom_test_wN`.
`E2E_WORKERS` sets the worker count (default 1; CI uses 2). `API_URL`, `WEB_URL` and `TEST_DATABASE_URL` from `src/env.ts` resolve per worker.

## Run on the factory
Commit and push the branch, then run `pnpm test:e2e:ci -- <area>- smoke.spec` from the root. It runs those specs for the pushed HEAD in `.github/workflows/e2e-targeted.yml`, waits, prints failing tests and the report download command, and exits with the result (codes and wait limits: `scripts/e2e-ci.mjs`).
- Flags: `--project=desktop|mobile|both` (default desktop), `-g "title pattern"`, `--staging` (build with `NEXT_PUBLIC_STAGING=1`). Smoke runs only when listed. Quarantined tests run when matched.
- A run fails when nothing matches or every match is skipped.
- `test:e2e` refuses to start when `FACTORY=1` and `CI` is unset; `E2E_LOCAL=1` overrides.

## Run locally (Mac)
- One-time: `pnpm db:up` and `pnpm --filter @greenroom/e2e exec playwright install chromium webkit`.
- `pnpm test:e2e -- <area>- smoke.spec` from the root builds everything first, then runs only the matching specs (args are Playwright path regex filters, plus any flags).
- With `CI` unset, `test:e2e` (root or `apps/e2e`) refuses to start unless a spec filter or `-g`/`--grep` is given; flags alone do not count, and `--list` is always allowed. `scripts/run-e2e.mjs` makes that decision (`scripts/e2e-guard.mjs`, unit tested) and drops literal `--` separators so filters reach Playwright. With `CI` set nothing changes.
- Fast loop after a build: `cd apps/e2e && pnpm exec playwright test --project=desktop -g "name"`.
- Global setup migrates the base test DB; extra worker DBs are created and migrated on first use. Set `TEST_DATABASE_URL` to override it.

## Write a spec
Put it in `tests/*.spec.ts` and import from `../src/fixtures.js`:
- `testApi.seed("band")` returns fixture ids/handles (`USERS`, `BANDS`, `GIG_IDS`... are also exported from `@greenroom/db`).
- `testApi.reset()`, `testApi.magicLinksFor(email)`.
- `loginAs(email)` creates the user + session and adds the session cookie to the browser `context`; `testApi.login(email)` returns the raw cookie for API-level `request` use.
- `db` is a Drizzle handle on the test DB for assertions.
- An auto fixture resets DB and fakes before every test, so start from `empty` and seed what you need.
- Calendar specs pin the clock: `seedBandFrozen(page, db, testApi)` from `tests/events-helpers.ts` seeds the band relative to the constant `FIXED_NOW`, calls `page.clock.setFixedTime` and `testApi.setClock(FIXED_NOW)`, so the month grid and the API's lineup locks and RSVP horizon never depend on the host date. `testApi.reset()` restores the API's real time (`testApi.clearClock()` does it mid-test); the offset keeps time flowing, it never freezes it.

## Drag and drop
Drag onto a target with `dragTo(page, source, target)` from `src/drag.ts`. It grows the viewport so dnd-kit cannot auto-scroll under the pointer, waits for the drop-over state (`data-drop-over`, or `over` and `attribute` options), then releases.
Lint flags hand-written `mouse.down()` / `mouse.up()`. For a gesture that is not a drag onto a target (swipe, resize, long press), add `// e2e-raw-mouse: <reason>` on the same or preceding line.

## Add a fake-control endpoint
1. Add the method to `apps/api/src/testing/testing.controller.ts` (read or mutate `this.registry.<fake>`, return JSON).
2. Add a matching typed method in `src/test-api.ts`.
3. New seed data goes in `packages/db/src/seed/` (add a scenario to `SCENARIOS` in `index.ts`).
The `/__test__` routes exist only when `INTEGRATIONS_MODE=fake` and `NODE_ENV` is not production.

Note: `NEXT_PUBLIC_*` vars are inlined at web build time, so the web build reads the API URL from the build environment.

## CI jobs
`e2e`, `e2e-staging` and `e2e-quarantine` in `.github/workflows/ci.yml` all call `.github/workflows/e2e-job.yml` (as does `e2e-targeted.yml`), which holds the Playwright container image, Postgres service, env and steps. Matrices and artifact report names are set in `ci.yml`. Checks show as `<job name> / run`.

## CI sharding
CI splits specs into duration-balanced shards (not Playwright's count-based `--shard`) using `shard-plan.json`.
`scripts/run-shard.mjs --project=X --shard=i/n` prints the `tests/*.spec.ts` filters for a shard; `--verify` (run in the `checks` job) fails unless every shard set covers each spec exactly once.
Specs missing from the plan go to the lightest shard by the project's median file time; planned files that no longer exist are ignored.

Refresh the plan from a recent run: `gh run download <run> -p 'timings-*' -D /tmp/timings`, then `node apps/e2e/scripts/shard-plan.mjs /tmp/timings --shards desktop=3,mobile=5` (add `--check` alone to print predicted per-shard seconds).
If you change shard counts, update the `e2e` matrix in `.github/workflows/ci.yml` to match.

## Staging build specs
`NEXT_PUBLIC_STAGING` is inlined at web build time, so staging-only UI needs its own build. A spec that depends on it skips unless the variable is `1` and must mention `NEXT_PUBLIC_STAGING` in its own source: that is how `run-shard.mjs --staging-build=files` picks the files for the `e2e-staging` CI job (desktop only). The job fails if any test in those files is skipped. The e2e shards build without the flag and skip them.
On the factory: `pnpm test:e2e:ci -- staging --staging`. On the Mac: `NEXT_PUBLIC_STAGING=1 pnpm test:e2e -- --project=desktop staging`.

## Fake Drive latency and call log
`FAKE_DRIVE_LATENCY_MS` (default 0) delays every fake Drive call (`getFile`, `listChildren`, `createFolder`, `rename`, `move`, `trash`, `updateContent`, `download`, `getThumbnail`) to mimic network time; export it before starting the API. `GET /__test__/media/calls` lists the adapter calls made since the last reset (`?clear=1` empties the log), used to assert how many Drive round trips a request needs. `DRIVE_ANCESTRY_CACHE_TTL_MS` (default 60000, 0 disables) controls the API's folder-ancestry cache; `/__test__/media/external` edits and `reset` clear it.

`POST /__test__/media/fail-get-file` (`{ fileId?, times? }`) makes fake Drive `getFile` throw a 503-style error for that file (any file when omitted) for `times` calls (default until cleared), and `POST /__test__/media/clear-failures` stops it; `reset` also clears it. Both drop the ancestry cache. `FakeDrive.failGetFile` and `clearFailures` in `tests/api-media-helpers.ts` wrap them.
