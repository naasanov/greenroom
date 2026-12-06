import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { buildState, readDeployed, sha256 } from "./migration-state.mjs";

function migrations() {
  const dir = mkdtempSync(join(tmpdir(), "mig-state-"));
  mkdirSync(join(dir, "meta"));
  writeFileSync(
    join(dir, "meta", "_journal.json"),
    JSON.stringify({ entries: [{ idx: 0, tag: "0000_init", when: 1 }] }),
  );
  writeFileSync(join(dir, "0000_init.sql"), "create table t();\n");
  return dir;
}

test("readDeployed hashes each journal entry's SQL file", () => {
  assert.deepEqual(readDeployed(migrations()), [
    { tag: "0000_init", hash: sha256("create table t();\n") },
  ]);
});

test("buildState passes STAGED_PRS through unparsed", () => {
  const dir = migrations();
  const applied = [{ hash: "h", created_at: 1 }];
  assert.deepEqual(buildState(applied, { STAGED_PRS: "12:abc,bad" }, dir), {
    applied,
    deployed: readDeployed(dir),
    stagedPrsEnv: "12:abc,bad",
  });
  assert.equal(buildState([], {}, dir).stagedPrsEnv, "");
});
