import assert from "node:assert/strict";
import { test } from "node:test";
import { harness, head, MAIN, pr } from "./fakes.mjs";
import { buildMergedTree } from "./steps/merge.mjs";

const M = "packages/db/migrations";
const journal = `${M}/meta/_journal.json`;

function merge(git, prs) {
  const x = harness({ git });
  x.run.mainSha = MAIN;
  return { ...buildMergedTree(x.run, prs), x };
}

test("migration-only conflicts keep ours, drop files without one, and commit", () => {
  const { merged, x } = merge(
    {
      conflicts: { 1: [journal, `${M}/0002_x.sql`] },
      ours: [journal],
    },
    [pr(1)],
  );
  assert.equal(merged.length, 1);
  assert.deepEqual(x.of("git", "keepOurs"), [[journal]]);
  assert.deepEqual(x.of("git", "removeFile"), [[`${M}/0002_x.sql`]]);
  assert.equal(x.of("git", "commitMerge").length, 1);
});

test("a conflict on a migration that main has skips the PR", () => {
  const sql = `${M}/0000_init.sql`;
  const { skipped, x } = merge(
    { conflicts: { 1: [sql] }, onMain: [sql], changes: { main: [sql] } },
    [pr(1)],
  );
  assert.equal(skipped[0].reason, `skipped: conflicts with main in ${sql}`);
  assert.equal(x.of("git", "abortMerge").length, 1);
});

test("a conflict is attributed to the earlier PR that changed the file", () => {
  const { merged, skipped } = merge(
    { conflicts: { 2: ["a"] }, changes: { [head(1)]: ["a"] } },
    [pr(1), pr(2)],
  );
  assert.deepEqual(
    merged.map((p) => p.number),
    [1],
  );
  assert.equal(skipped[0].reason, "skipped: conflicts with #1 in a");
});

test("a failed merge with no conflicted files is skipped", () => {
  const { skipped } = merge({ conflicts: { 1: [] } }, [pr(1)]);
  assert.equal(
    skipped[0].reason,
    "skipped: conflicts with an earlier change in unknown files",
  );
});

test("a head that cannot be fetched is skipped without merging", () => {
  const { skipped, x } = merge({ fetchFails: [1] }, [pr(1)]);
  assert.equal(
    skipped[0].reason,
    "skipped: could not fetch head (no such ref)",
  );
  assert.deepEqual(x.of("git", "merge"), []);
});
