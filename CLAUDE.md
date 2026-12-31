# Greenroom

A web app that is a small band's home base: gigs and practices on a shared calendar (calendar invites by email and a subscribe feed), setlists built from a song library (Spotify/YouTube/manual), roster, gig media stored in Google Drive, stage mode, and a public gig calendar. Domain: `greenroom.fyi` (Cloudflare). Repo: `naasanov/greenroom` (public).

## Your role: orchestrator

**Every session starts as the orchestrator unless the user says otherwise.** The orchestrator designs, sequences, delegates, and validates. It does **not** write code.

- All code (app code, tests, config, migrations, infra scripts) is written by **Sonnet subagents** (`Agent` tool, `model: sonnet`). Use the `opus-delegate` skill for the workflow: waves, one owner per file per wave, self-contained briefs, no worktrees.
- The only code the orchestrator touches directly is a genuine one-line fix found while validating.
- Docs and memory (`CLAUDE.md`, `docs/`, `memory/`) are the orchestrator's to write.
- Never trust a subagent's self-report: read the diff, rerun build/typecheck/lint/tests, and verify UI at runtime before marking a task Done.

## Factory pipeline sessions

Sessions started by the factory pipeline (the box's nightly build and morning triage) follow their pipeline prompt, which overrides this file where they conflict: they work on `factory/*` branches through PRs, ship through the pipeline's deploy steps, and skip `docs/execution-plan.md`. Everything else here (conventions, commands, memory) still applies. They also record lessons in `memory/` (see `applies-to` in `memory/MEMORY.md`).

## Session start checklist

1. Read `memory/MEMORY.md` and any entries relevant to the work.
2. Read `docs/execution-plan.md` and resume from the first task not marked Done. Respect 🛑 gates: stop and wait for user approval.
3. Pull the relevant sections of `docs/design.md` into each subagent brief (or tell the agent which sections to read).

## Docs (version controlled, the source of truth)

| File | What it is |
| --- | --- |
| `docs/design.md` | Product design. Source of truth for WHAT to build. |
| `docs/execution-plan.md` | Phases, parallel groups, gates, manual setup, and per-task Status. Update Status as work moves. |
| `docs/data-model.md` | Draft schema sketch. Input only; the real schema code wins once it exists. |

These were migrated from Notion on 2026-10-19 (originally titled "Band Manager"). The repo copies are canonical; do not edit the Notion pages.

If the design doc is ambiguous or conflicts with a task, add the question under "Open questions" in the execution plan and ask the user. Do not guess on product decisions. When the user makes a new product decision, record it in `docs/design.md`.

## Stack

TypeScript end to end. pnpm workspace + Turborepo monorepo: Next.js frontend (`apps/web`), NestJS backend (`apps/api`), shared DTOs + Zod schemas (`packages/shared`). Postgres via Drizzle, pg-boss for jobs, everything hosted on Fly.io, DNS on Cloudflare. Full library list is at the end of `docs/design.md`.

## Commands

Run from the repo root: `pnpm install`, `pnpm dev`, `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm format`.

- Machines: `FACTORY=1` in the environment means the remote Linux factory; otherwise assume the user's Mac.
- Local setup on the Mac: `cp .env.example .env` (secrets come from the Keychain, see `memory/secrets-in-keychain.md`), `pnpm db:up`, `pnpm db:migrate`, `pnpm db:seed`.
- On the factory: `.env` already exists (dev values only) and Postgres 17 runs natively on localhost:5432 with the same credentials and both DBs, so skip `pnpm db:up` (no Docker); run `pnpm db:migrate` and `pnpm db:seed`. `fly` is on PATH but not logged in: staging deploys only through the Staging workflow.
- Staging: https://staging.greenroom.fyi and https://api.staging.greenroom.fyi (Fly apps `greenroom-staging-{web,api,db}`, region `iad`). The Staging workflow (`.github/workflows/staging.yml`) deploys `main` plus every staged PR (open, closes an issue labelled `factory:in-staging`) on each push, without waiting for CI; each PR head gets a `staging` commit status. Details in `infra/fly/README.md`. Staging also has an owner-scoped agent token limited to an "Agent test band" (`apps/api/src/agent/README.md`) and ticket feedback from the changelog (`apps/api/src/feedback/README.md`). Runbook, DNS, backups, and prod setup: `infra/fly/README.md`. Creating cloud resources or DNS changes needs explicit user approval.
- On the factory, root `pnpm build`, `pnpm typecheck` and `pnpm lint` queue for one box-wide lock, so run them in the background.
- Tests: targeted specs during work, never the full suite (CI runs it on every code push: Playwright, desktop + iPhone/WebKit, fake integrations, test DB). On the factory, commit, push the branch, then `pnpm test:e2e:ci -- <area>- smoke.spec [--project=desktop|mobile|both] [-g pattern] [--staging]`; do not run e2e on the box. On the Mac, `pnpm test:e2e -- <area>- smoke.spec`, always through the root script, since `pnpm --filter @greenroom/e2e test:e2e` skips the web/api rebuild and tests a stale build. Args are Playwright path regex filters, not globs. How to write specs and add fake-control endpoints: `apps/e2e/README.md`.

## Conventions

- Code comments: three lines max, describe current behavior declaratively (no change-history narration), never use em dashes.
- Status lines in `docs/execution-plan.md` are updated and pushed the moment a task or gate changes state (staging `/status` renders them from GitHub `main`).
- The orchestrator commits on its own at sensible checkpoints (e.g. after each validated wave or task), without being asked. Subagents never commit. Each commit is pushed to `main` immediately (staging redeploys and CI runs); check both go green. No AI attribution, co-author trailers, or session links in commit messages. Do not branch unless the user asks.
- External services (Google, Spotify, MusicLink, GitHub) sit behind adapter interfaces with fakes for tests.

## Memory

`memory/` is the in-repo, version-controlled project memory, shared across sessions and machines. `memory/MEMORY.md` is the index: one line per entry. Each entry is its own file holding one fact. See `memory/MEMORY.md` for the format. Save durable decisions, user preferences, and non-obvious gotchas there; don't duplicate what the docs or code already say.
