---
name: staged-pr-conflicts
description: staging skips a PR that conflicts with another staged PR; keep edits to shared files additive and test-merge against every other staged PR before pushing
type: feedback
applies-to: all
---

The Staging workflow merges main plus every staged PR; a PR that conflicts with another staged PR gets `skipped: conflicts with #<n>` and never reaches staging. On 2026-12-03 epic #203 (PR #226) was skipped because its agent refactored `createIssue` and an import line in `apps/api/src/integrations/github/github*.real.ts`, which staged PR #199 (shared HTTP helper) also rewrote. Rewriting the change as purely additive (new methods appended, existing functions and import lines untouched) merged cleanly.

**Why:** merging `origin/main` cannot fix a conflict with a sibling staged PR, and the PR stays off staging until one side changes.

**How to apply:** in briefs touching files that open PRs also touch (`gh pr list` then `git diff --stat main...origin/<branch>`), tell the agent to add rather than refactor existing code there. After committing a staged unit and before pushing it, run `pnpm check:staged-conflicts` and fix every conflict it names. It refuses uncommitted tracked changes (stash local workarounds first) and needs `GH_TOKEN` (`GH_TOKEN=$(gh auth token)` where unset). Exit 1 means conflicts, 2 a GitHub or git failure, 3 a dirty tree. A conflict with a PR that itself conflicts with main may only clear once that PR is updated. Related: [[migration-journal-collisions]].

Seen again: 2026-12-09, #221. The clock module import was added on the line right after `ChordsModule` in `apps/api/src/app.module.ts`, exactly where staged PR #157 adds `AudioMarkersModule`, so staging skipped the PR even though both edits were additive; two insertions at the same anchor conflict. The pre-push `git merge-tree` check was run on uncommitted work and passed falsely. Insert new imports and list entries away from other open PRs' anchors, and run the conflict check after committing.

Seen again: 2026-12-27, units for tech-debt tickets on upload code. One rewrote `applyFilesPatch` and `finalizeFile` in `uploads.service.ts`, which the staged Files upload tray (PR #323) already rewrites; another named files and fields that exist only on that branch. Both were built or planned against `main` and could not ship. Before building a unit, run `git diff --stat main...origin/<branch>` for every open staged PR and compare it with the spec's files; an overlap means defer with a decision, not build.
