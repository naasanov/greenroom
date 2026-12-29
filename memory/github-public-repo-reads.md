---
name: github-public-repo-reads
description: the repos are public, so anyone can comment or react; api reads of GitHub comments must filter by author, bound fan-out and cache longer than the poll
type: project
applies-to: apps/api/src/integrations/github/**, apps/api/src/feedback/**, apps/api/src/staging/**
---

The feedback status read first fetched reactions for every comment with a reaction, in parallel, on every poll. Any GitHub user can react to a comment or post a marker-looking comment on a public repo, so cost and content were attacker-controlled (2026-12-28, staging feedback status).

**Why:** the shared `GITHUB_FEEDBACK_TOKEN` quota also serves the changelog and feedback creation, and a forged marker comment would render in the owner's panel.

**How to apply:** accept only comments written by the app's own login (`GET /user`, cached), fetch reactions only for marker comments, bound concurrency and total calls per refresh, paginate, and use `TtlCache` (single-flight, stale on error) with a TTL above the web poll interval. A failure on one issue must not fail the endpoint.
