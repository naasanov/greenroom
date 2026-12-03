import assert from "node:assert/strict";
import { test } from "node:test";
import {
  checkGenerateResult,
  checkSnapshotChain,
} from "./check-migration-snapshots.mjs";

const entries = ["0000_init", "0001_a", "0002_b"].map((tag, idx) => ({
  idx,
  tag,
}));
const good = {
  "0000_init": { id: "s0", prevId: "root" },
  "0001_a": { id: "s1", prevId: "s0" },
  "0002_b": { id: "s2", prevId: "s1" },
};
const check = (snapshots) =>
  checkSnapshotChain(entries, (tag) => snapshots[tag] ?? null);

test("a good snapshot chain passes", () => {
  assert.deepEqual(check(good), []);
});

test("a wrong prevId fails naming the migration", () => {
  const problems = check({ ...good, "0002_b": { id: "s2", prevId: "s0" } });
  assert.equal(problems.length, 1);
  assert.match(problems[0], /0002_b has snapshot prevId s0, expected s1/);
});

test("a missing snapshot fails naming the migration", () => {
  const problems = check({ ...good, "0001_a": undefined });
  assert.deepEqual(problems, [
    "migration 0001_a has no snapshot in migrations/meta",
  ]);
});

const clean = {
  status: 0,
  output: "No schema changes, nothing to migrate",
  changes: "",
};

test("a generate run with nothing to do passes", () => {
  assert.deepEqual(checkGenerateResult(clean), []);
});

test("a generate run that exits 0 on an interactive prompt fails", () => {
  const output = "Error: Interactive prompts require a TTY terminal";
  assert.equal(checkGenerateResult({ ...clean, output }).length, 1);
});

test("a timed out generate run fails", () => {
  assert.equal(checkGenerateResult({ ...clean, status: null }).length, 1);
});

test("new and modified migration files fail", () => {
  const changes = " M meta/_journal.json\n?? 0003_c.sql\n";
  const problems = checkGenerateResult({ ...clean, changes });
  assert.match(problems[0], /_journal\.json\n\?\? 0003_c\.sql/);
});
