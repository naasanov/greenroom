import assert from "node:assert/strict";
import { test } from "node:test";
import {
  attributeConflict,
  currentRelease,
  decideFailure,
  formatStagedPrs,
  hashFromImageRef,
  isChanged,
  isResolvableMigrationConflict,
  needsDeploy,
  orphanComment,
  orphanMarker,
} from "./deploy.mjs";

const M = "packages/db/migrations";

test("migration conflicts: journal, snapshot and new sql resolve; others do not", () => {
  const none = () => false;
  assert.equal(
    isResolvableMigrationConflict(`${M}/meta/_journal.json`, none),
    true,
  );
  assert.equal(
    isResolvableMigrationConflict(`${M}/meta/0031_snapshot.json`, none),
    true,
  );
  assert.equal(isResolvableMigrationConflict(`${M}/0031_x.sql`, none), true);
  assert.equal(
    isResolvableMigrationConflict(`${M}/0031_x.sql`, () => true),
    false,
  );
  assert.equal(isResolvableMigrationConflict("apps/api/a.ts", none), false);
});

test("attributeConflict names the first source touching the files", () => {
  const sources = [
    { label: "main", files: ["x"] },
    { label: "#3", files: ["a", "b"] },
    { label: "#4", files: ["a"] },
  ];
  assert.deepEqual(attributeConflict(["a", "c"], sources), {
    label: "#3",
    files: ["a"],
  });
  assert.deepEqual(attributeConflict(["x"], sources), {
    label: "main",
    files: ["x"],
  });
  assert.equal(attributeConflict(["zzz"], sources), null);
});

test("hashFromImageRef reads h-<hex> tags only", () => {
  assert.equal(hashFromImageRef("registry.fly.io/app:h-abc123"), "abc123");
  assert.equal(hashFromImageRef("registry.fly.io/app:deployment-01H"), null);
  assert.equal(hashFromImageRef("registry.fly.io/app"), null);
  assert.equal(hashFromImageRef(undefined), null);
});

test("currentRelease picks the newest complete release", () => {
  const releases = [
    { Version: 9, Status: "failed", ImageRef: "r/app:h-bad" },
    { Version: 8, Status: "complete", ImageRef: "r/app:h-aaa" },
    { Version: 7, Status: "complete", ImageRef: "r/app:h-old" },
  ];
  assert.deepEqual(currentRelease(releases), {
    imageRef: "r/app:h-aaa",
    hash: "aaa",
  });
  assert.deepEqual(currentRelease([]), { imageRef: null, hash: null });
  assert.deepEqual(currentRelease(null), { imageRef: null, hash: null });
});

test("formatStagedPrs and needsDeploy", () => {
  assert.equal(
    formatStagedPrs([
      { number: 1, headRefOid: "a" },
      { number: 2, headRefOid: "b" },
    ]),
    "1:a,2:b",
  );
  assert.equal(formatStagedPrs([]), "");
  assert.equal(needsDeploy("a", "a"), false);
  assert.equal(needsDeploy("a", "b"), true);
  assert.equal(needsDeploy("a", null), true);
  assert.equal(needsDeploy(null, "a"), true);
});

test("decideFailure retries once when new PRs are in the set", () => {
  assert.deepEqual(
    decideFailure({ attempt: 1, changedMerged: [4], kind: "build" }),
    {
      action: "retry",
      drop: [4],
      reason: "failed: build",
    },
  );
  assert.equal(
    decideFailure({ attempt: 1, changedMerged: [], kind: "health check" })
      .action,
    "fail",
  );
  assert.equal(
    decideFailure({ attempt: 2, changedMerged: [4], kind: "migration check" })
      .action,
    "fail",
  );
});

test("isChanged: no status or unfinished status", () => {
  assert.equal(isChanged(undefined), true);
  assert.equal(isChanged({ state: "pending", description: "deploying" }), true);
  assert.equal(
    isChanged({ state: "failure", description: "skipped: x" }),
    true,
  );
  assert.equal(
    isChanged({ state: "success", description: "live on staging" }),
    false,
  );
  assert.equal(
    isChanged({ state: "failure", description: "failed: build" }),
    false,
  );
});

test("orphan comment carries the marker", () => {
  assert.ok(orphanComment("0031_x", 7).startsWith(orphanMarker("0031_x")));
  assert.match(orphanComment("0031_x", 7), /#7/);
});
