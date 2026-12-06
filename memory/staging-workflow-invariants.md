---
name: staging-workflow-invariants
description: Rules the staging rebuild workflow and its scripts must keep (public repo, migration state, statuses, live set); review found each one broken once
type: feedback
applies-to: scripts/staging/**, packages/shared/src/staging-wire.js, .github/workflows/staging.yml, apps/api/src/staging/**, apps/api/src/integrations/github/github-repo.*, apps/web/src/components/staging/**
---

The staging workflow (`.github/workflows/staging.yml`, driver `scripts/staging/deploy.mjs`) runs with Fly and GitHub write tokens on a public repo. Invariants:

- Merged-tree code never runs on the runner: scripts and tomls come from main's checkout, `turbo prune` runs with `--skip-infer` (a global turbo otherwise delegates to a repo-local binary), secrets are step-scoped, actions are SHA-pinned, nothing from flyctl JSON (it holds the owner's email) or a full command line is printed.
- The prod-reach guard fails closed: only an explicit unauthorized/not-found answer counts as unreachable.
- Migration state is re-read before every attempt; a failed attempt may have applied migrations, and stale state bumps `when` below the newest applied row so drizzle skips them.
- Orphan migrations belong only to PRs that left the staged set; skipped, excluded or dropped PRs are still staged.
- Every head marked `pending` ends the run with success, failure or error (terminal failure, abort, finalizer). A live main keeps its success on a failed re-run.
- The changelog's live set changes at push time (new heads have no status), so anything comparing live keys must wait for `deploying` to be false.
- The changelog lists every staged PR whatever its status (the owner gives feedback during deploys). Never filter the list by status; anything meaning "live" filters `groups` on `status === "live"`.

**Why:** the 2026-11-29 epic (#202, PR #211) review found each of these broken once before merge.

**How to apply:** paste this into any brief touching these files, and add a unit test with each new branch of the driver's policy (pure helpers are in `policy.mjs`; `attempt()` and `main()` run against the fake ports in `fakes.mjs`). Related: [[migration-journal-collisions]], [[fly-infra-gotchas]].
