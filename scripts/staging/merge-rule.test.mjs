import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeGit, head, MAIN, pr } from "./fakes.mjs";
import { mergeStaged } from "./merge-rule.mjs";
import { buildMergedTree } from "./steps/merge.mjs";

const M = "packages/db/migrations";
const journal = `${M}/meta/_journal.json`;

function run(opts, prs) {
  const events = [];
  const git = fakeGit(events, opts);
  return { events, git, result: mergeStaged(git, MAIN, prs) };
}

test("heads merge in order and a skipped head is not a later head's blame", () => {
  const { result, events } = run(
    {
      conflicts: { 2: ["a"], 3: ["a"] },
      changes: { [head(1)]: ["b"], [head(2)]: ["a"], main: [] },
    },
    [pr(1), pr(2), pr(3)],
  );
  assert.deepEqual(
    result.merged.map((p) => p.number),
    [1],
  );
  assert.deepEqual(
    result.skipped.map((s) => [s.pr.number, s.hit]),
    [
      [2, null],
      [3, null],
    ],
  );
  assert.deepEqual(
    events.filter((e) => e[1] === "merge").map((e) => e[2]),
    [1, 2, 3],
  );
});

test("a conflict is attributed to main before any earlier head", () => {
  const { result } = run(
    { conflicts: { 2: ["a"] }, changes: { main: ["a"], [head(1)]: ["a"] } },
    [pr(1), pr(2)],
  );
  assert.deepEqual(result.skipped[0].hit, { label: "main", files: ["a"] });
});

test("regenerated migration conflicts are resolved and attributable", () => {
  const { result } = run(
    {
      conflicts: { 1: [journal] },
      ours: [journal],
      changes: { main: [journal] },
    },
    [pr(1)],
  );
  assert.equal(result.merged.length, 1);
  assert.equal(result.resolved[0].attribute().label, "main");
});

test("a conflicted migration file with no ours side is removed", () => {
  const sql = `${M}/0001_new.sql`;
  const { result, events } = run({ conflicts: { 1: [sql] } }, [pr(1)]);
  assert.equal(result.merged.length, 1);
  assert.deepEqual(
    events.filter((e) => e[1] === "removeFile" || e[1] === "keepOurs"),
    [["git", "removeFile", sql]],
  );
});

test("a conflict mixing migration and other files is skipped, not resolved", () => {
  const { result, events } = run(
    { conflicts: { 1: [journal, "a"] }, ours: [journal] },
    [pr(1)],
  );
  assert.equal(result.merged.length, 0);
  assert.equal(result.resolved.length, 0);
  assert.deepEqual(result.skipped[0].files, [journal, "a"]);
  assert.ok(events.some((e) => e[1] === "abortMerge"));
  assert.ok(!events.some((e) => e[1] === "commitMerge"));
});

test("a failed merge with no conflicted files is skipped with empty files", () => {
  const { result, events } = run({ conflicts: { 1: [] } }, [pr(1)]);
  assert.equal(result.merged.length, 0);
  assert.deepEqual(result.skipped[0].files, []);
  assert.equal(result.skipped[0].hit, null);
  assert.ok(events.some((e) => e[1] === "abortMerge"));
});

test("a local head is merged without a fetch and a fetch failure skips the head", () => {
  const local = { number: "HEAD", label: "HEAD", headRefOid: "h", local: true };
  const { result } = run({ fetchFails: [1, "HEAD"] }, [pr(1), local]);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].fetchError.message, "no such ref");
  assert.deepEqual(result.merged, [local]);
});

test("the staging step reports the same skips as the shared rule", () => {
  const opts = {
    conflicts: { 2: ["a"] },
    changes: { [head(1)]: ["a"] },
  };
  const direct = run(opts, [pr(1), pr(2)]).result;
  const events = [];
  const built = buildMergedTree({ git: fakeGit(events, opts), mainSha: MAIN }, [
    pr(1),
    pr(2),
  ]);
  assert.deepEqual(
    built.merged.map((p) => p.number),
    direct.merged.map((p) => p.number),
  );
  assert.equal(
    built.skipped[0].reason,
    `skipped: conflicts with ${direct.skipped[0].hit.label} in ${direct.skipped[0].hit.files.join(", ")}`,
  );
});
