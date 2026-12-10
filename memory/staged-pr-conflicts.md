---
name: staged-pr-conflicts
description: staging skips a PR that conflicts with another staged PR; keep edits to shared files additive and test-merge against every open PR before pushing
type: feedback
applies-to: all
---

The Staging workflow merges main plus every staged PR; a PR that conflicts with another staged PR gets `skipped: conflicts with #<n>` and never reaches staging. On 2026-12-03 epic #203 (PR #226) was skipped because its agent refactored `createIssue` and an import line in `apps/api/src/integrations/github/github*.real.ts`, which staged PR #199 (shared HTTP helper) also rewrote. Rewriting the change as purely additive (new methods appended, existing functions and import lines untouched) merged cleanly.

**Why:** merging `origin/main` cannot fix a conflict with a sibling staged PR, and the PR stays off staging until one side changes.

**How to apply:** in briefs touching files that open PRs also touch (`gh pr list` then `git diff --stat main...origin/<branch>`), tell the agent to add rather than refactor existing code there. Before pushing a staged unit, run `git merge-tree --write-tree --name-only HEAD origin/<branch>` for every open PR branch and fix any conflict in a file this PR changed. Related: [[migration-journal-collisions]].

Seen again: 2026-12-09, #221. The clock module import was added on the line right after `ChordsModule` in `apps/api/src/app.module.ts`, exactly where staged PR #157 adds `AudioMarkersModule`, so staging skipped the PR even though both edits were additive; two insertions at the same anchor conflict. The pre-push `git merge-tree` check was run on uncommitted work and passed falsely. Insert new imports and list entries away from other open PRs' anchors, and run the merge-tree check after committing.
