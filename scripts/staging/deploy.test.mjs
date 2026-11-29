import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appendMigrationNote,
  attributeConflict,
  cancelledTargets,
  changedPrs,
  classifyProdProbe,
  errLine,
  neverLivePrs,
  needsPending,
  orphanCandidates,
  currentRelease,
  decideFailure,
  formatStagedPrs,
  hashFromImageRef,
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

const pr = (number, sha) => ({ number, headRefOid: sha });
const sts = (o) => new Map(Object.entries(o));

test("needsPending only when the head has no status", () => {
  assert.equal(needsPending(undefined), true);
  assert.equal(
    needsPending({ state: "failure", description: "skipped: x" }),
    false,
  );
  assert.equal(needsPending({ state: "pending" }), false);
});

test("changedPrs: unfinished heads or PRs missing from the previous set", () => {
  const included = [pr(1, "a"), pr(2, "b"), pr(3, "c"), pr(4, "d"), pr(5, "e")];
  const statuses = sts({
    a: { state: "success" },
    b: { state: "pending" },
    c: { state: "error" },
    d: { state: "failure", description: "skipped: x" },
  });
  assert.deepEqual(
    [...changedPrs(included, statuses, [1, 2, 3, 4, 5])],
    [2, 3, 5],
  );
  assert.deepEqual(
    [...changedPrs(included, statuses, [1])].sort(),
    [2, 3, 4, 5],
  );
  assert.deepEqual([...changedPrs([pr(1, "a")], statuses, undefined)], [1]);
});

test("neverLivePrs: no status or pending", () => {
  const included = [pr(1, "a"), pr(2, "b"), pr(3, "c"), pr(4, "d")];
  const statuses = sts({
    a: { state: "success" },
    b: { state: "pending" },
    d: { state: "failure", description: "skipped: x" },
  });
  assert.deepEqual([...neverLivePrs(included, statuses)], [2, 3]);
});

test("orphanCandidates: gone PRs own orphans, dropped but staged ones do not", () => {
  assert.deepEqual(
    orphanCandidates({
      previous: [1, 2, 3, 3, 4],
      merged: [1],
      staged: [1, 3],
    }),
    { gone: [2, 4], dropped: [3] },
  );
  assert.deepEqual(orphanCandidates({ previous: [], merged: [], staged: [] }), {
    gone: [],
    dropped: [],
  });
});

test("appendMigrationNote appends only when it fits in 140 characters", () => {
  assert.equal(
    appendMigrationNote("failed: build", "0031_x"),
    "failed: build (migration 0031_x stays applied)",
  );
  const long = "f".repeat(130);
  assert.equal(appendMigrationNote(long, "0031_x"), long);
});

test("classifyProdProbe fails closed", () => {
  assert.equal(classifyProdProbe({ ok: true }).kind, "reachable");
  const denied = classifyProdProbe({
    ok: false,
    output: 'noise\nError: Could not find App "x"\nmore',
  });
  assert.equal(denied.kind, "unreachable");
  assert.match(denied.line, /Could not find App/);
  assert.equal(
    classifyProdProbe({ ok: false, output: "Error: not authorized" }).kind,
    "unreachable",
  );
  assert.equal(
    classifyProdProbe({ ok: false, output: "connection reset by peer" }).kind,
    "unknown",
  );
  assert.equal(classifyProdProbe({ ok: false, output: "" }).kind, "unknown");
});

test("errLine keeps one short line and hides command lines", () => {
  assert.equal(errLine(new Error("a\nb")), "a");
  assert.equal(errLine(new Error("x".repeat(500))).length, 300);
  const e = Object.assign(
    new Error("Command failed: flyctl deploy --secret s"),
    {
      status: 2,
    },
  );
  assert.equal(errLine(e), "command failed (exit 2)");
});

test("cancelledTargets: pending statuses of this run only", () => {
  const url = "https://x/runs/9";
  const entries = [
    { sha: "a", status: { state: "pending", target_url: url } },
    { sha: "b", status: { state: "pending", target_url: "https://x/runs/8" } },
    { sha: "c", status: { state: "success", target_url: url } },
    { sha: "d", status: undefined },
  ];
  assert.deepEqual(cancelledTargets(entries, url), ["a"]);
  assert.deepEqual(cancelledTargets(entries, undefined), []);
});

test("orphan comment carries the marker", () => {
  assert.ok(orphanComment("0031_x", 7).startsWith(orphanMarker("0031_x")));
  assert.match(orphanComment("0031_x", 7), /#7/);
});
