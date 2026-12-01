import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  buildEntries,
  hashFiles,
  listFiles,
  pruneArgs,
} from "./input-hash.mjs";

const b = (s) => Buffer.from(s);
const tree = {
  dockerfile: b("d"),
  dockerignore: b("i"),
  turbo: b("t"),
  tsconfigBase: b("c"),
};
const main = { toml: b("m") };

test("hashFiles is stable, hex, and order and content sensitive", () => {
  const a = [
    ["a", b("1")],
    ["b", b("2")],
  ];
  assert.match(hashFiles(a), /^[0-9a-f]{64}$/);
  assert.equal(hashFiles(a), hashFiles([...a]));
  assert.notEqual(hashFiles(a), hashFiles([...a].reverse()));
  assert.notEqual(
    hashFiles(a),
    hashFiles([
      ["a", b("1")],
      ["b", b("3")],
    ]),
  );
});

test("hashFiles separates name from content", () => {
  assert.notEqual(hashFiles([["ab", b("c")]]), hashFiles([["a", b("bc")]]));
});

test("buildEntries labels each fixed input and each one affects the hash", () => {
  const base = buildEntries({ pruned: [["json/x", b("x")]], tree, main });
  assert.deepEqual(
    base.map((e) => e[0]),
    [
      "prune/json/x",
      "tree/Dockerfile",
      "tree/.dockerignore",
      "tree/turbo.json",
      "tree/tsconfig.base.json",
      "main/staging.toml",
    ],
  );
  const h = hashFiles(base);
  for (const [k, group] of [
    ["dockerfile", "tree"],
    ["dockerignore", "tree"],
    ["turbo", "tree"],
    ["tsconfigBase", "tree"],
    ["toml", "main"],
  ]) {
    const t = { ...tree };
    const m = { ...main };
    (group === "tree" ? t : m)[k] = b("changed");
    assert.notEqual(
      hashFiles(
        buildEntries({ pruned: [["json/x", b("x")]], tree: t, main: m }),
      ),
      h,
      k,
    );
  }
});

test("listFiles sorts and skips .turbo and node_modules", () => {
  const d = mkdtempSync(join(tmpdir(), "ih-test-"));
  try {
    mkdirSync(join(d, "full/.turbo"), { recursive: true });
    mkdirSync(join(d, "full/node_modules"), { recursive: true });
    writeFileSync(join(d, "z.txt"), "z");
    writeFileSync(join(d, "full/a.txt"), "a");
    writeFileSync(join(d, "full/.turbo/x"), "x");
    writeFileSync(join(d, "full/node_modules/y"), "y");
    assert.deepEqual(
      listFiles(d).map((e) => e[0]),
      ["full/a.txt", "z.txt"],
    );
  } finally {
    rmSync(d, { recursive: true, force: true });
  }
});

test("pruneArgs skips turbo version inference", () => {
  const args = pruneArgs("@greenroom/api", "/tmp/o");
  assert.ok(args.includes("--skip-infer"));
  assert.ok(args.indexOf("--skip-infer") < args.indexOf("prune"));
  assert.deepEqual(args.slice(-2), ["--out-dir", "/tmp/o"]);
});
