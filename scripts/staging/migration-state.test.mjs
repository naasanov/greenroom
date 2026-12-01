import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { parseStagedPrs, readDeployed, sha256 } from "./migration-state.mjs";

test("readDeployed hashes each journal entry's SQL file", () => {
  const dir = mkdtempSync(join(tmpdir(), "mig-state-"));
  mkdirSync(join(dir, "meta"));
  writeFileSync(
    join(dir, "meta", "_journal.json"),
    JSON.stringify({ entries: [{ idx: 0, tag: "0000_init", when: 1 }] }),
  );
  writeFileSync(join(dir, "0000_init.sql"), "create table t();\n");
  assert.deepEqual(readDeployed(dir), [
    { tag: "0000_init", hash: sha256("create table t();\n") },
  ]);
});

test("parseStagedPrs handles empty, unset and lists", () => {
  assert.deepEqual(parseStagedPrs(undefined), []);
  assert.deepEqual(parseStagedPrs(""), []);
  assert.deepEqual(parseStagedPrs("12:abc,34:def"), [12, 34]);
});
