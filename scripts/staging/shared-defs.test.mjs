import assert from "node:assert/strict";
import { copyFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  parseStagedPrs,
  STAGING_LABEL,
  stagedPrNumbers,
} from "../../packages/shared/src/staging-wire.js";
import { formatStagedPrs } from "./policy.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../..");
const read = (f) => readFileSync(join(root, f), "utf8");

test("the staging label keeps its GitHub name", () => {
  assert.equal(STAGING_LABEL, "factory:in-staging");
});

test("parseStagedPrs keeps only well-formed <number>:<sha> pairs", () => {
  assert.deepEqual(parseStagedPrs("12:abc123, 7:DEF456,bad,:x,3:,4,5:zz"), [
    { number: 12, sha: "abc123" },
    { number: 7, sha: "DEF456" },
  ]);
  assert.deepEqual(parseStagedPrs(undefined), []);
  assert.deepEqual(parseStagedPrs(""), []);
});

test("stagedPrNumbers also counts entries with a missing or odd sha", () => {
  assert.deepEqual(stagedPrNumbers(undefined), []);
  assert.deepEqual(stagedPrNumbers(""), []);
  assert.deepEqual(stagedPrNumbers("12:abc,34:def"), [12, 34]);
  assert.deepEqual(
    stagedPrNumbers(" 3: ,4,5:zz,6abc,-2:a,bad,:x,,"),
    [3, 4, 5, 6, -2],
  );
});

test("both parsers read what the driver writes", () => {
  const list = formatStagedPrs([
    { number: 1, headRefOid: "a".repeat(40) },
    { number: 22, headRefOid: "0f".repeat(20) },
  ]);
  assert.deepEqual(stagedPrNumbers(list), [1, 22]);
  assert.deepEqual(
    parseStagedPrs(list).map((p) => p.number),
    [1, 22],
  );
});

test("migration-state.mjs runs when shipped alone", () => {
  const dir = mkdtempSync(join(tmpdir(), "shipped-"));
  try {
    const copy = join(dir, "migration-state.mjs");
    copyFileSync(join(here, "migration-state.mjs"), copy);
    execFileSync(process.execPath, [
      "--input-type=module",
      "-e",
      `await import(${JSON.stringify(copy)})`,
    ]);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// The workflow runs these from a checkout with no install and no build.
test("workflow scripts import only node builtins and checked-in sources", () => {
  const seen = new Set();
  const walk = (file) => {
    if (seen.has(file)) return;
    seen.add(file);
    const source = readFileSync(file, "utf8");
    for (const m of source.matchAll(
      /^(?:import|export)\s(?:[^;'"]*?\sfrom\s+)?["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']/gm,
    )) {
      const spec = m[1] ?? m[2];
      if (spec.startsWith("node:")) continue;
      const at = `${relative(root, file)} imports ${spec}`;
      assert.ok(spec.startsWith("."), at);
      const target = resolve(dirname(file), spec);
      assert.doesNotMatch(relative(root, target), /node_modules|dist/, at);
      assert.match(target, /\.m?js$/, at);
      walk(target);
    }
  };
  for (const entry of ["deploy", "gate", "journal", "input-hash"])
    walk(join(here, `${entry}.mjs`));
  assert.ok(seen.has(join(root, "packages/shared/src/staging-wire.js")));
  assert.ok(seen.has(join(here, "steps/verify.mjs")));
  assert.equal(JSON.parse(read("packages/shared/package.json")).type, "module");
});

test("both Dockerfiles prune with the lockfile's turbo", () => {
  const locked =
    /^importers:\n[\s\S]*?^ {2}\.:\n[\s\S]*?^ {6}turbo:\n.*\n {8}version: (\S+)$/m.exec(
      read("pnpm-lock.yaml"),
    )?.[1];
  assert.match(locked ?? "", /^\d+\.\d+\.\d+$/);
  for (const app of ["api", "web"]) {
    const installs = [
      ...read(`apps/${app}/Dockerfile`).matchAll(/\bturbo@(\S+)/g),
    ].map((m) => m[1]);
    assert.deepEqual(installs, [locked], `apps/${app}/Dockerfile`);
  }
});
