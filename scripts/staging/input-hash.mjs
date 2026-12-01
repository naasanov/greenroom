#!/usr/bin/env node
// Prints the sha256 of everything that decides a staging app's image.
// Usage: node scripts/staging/input-hash.mjs --tree <mergedDir> --app <api|web> --main <mainDir>
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { pathToFileURL } from "node:url";

export const PACKAGES = { api: "@greenroom/api", web: "@greenroom/web" };
const SKIP_DIRS = new Set([".turbo", "node_modules"]);

/** Every file under dir as a sorted [posix relative path, bytes] list, skipping .turbo and node_modules. */
export function listFiles(dir) {
  const out = [];
  const walk = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) {
        if (!SKIP_DIRS.has(e.name)) walk(p);
      } else if (e.isFile() || statSync(p).isFile()) {
        out.push([relative(dir, p).split(sep).join("/"), readFileSync(p)]);
      }
    }
  };
  walk(dir);
  return out.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

/** sha256 hex over `<name>\0<bytes>\0` for each entry in the given order. */
export function hashFiles(entries) {
  const h = createHash("sha256");
  for (const [name, bytes] of entries) {
    h.update(name);
    h.update("\0");
    h.update(bytes);
    h.update("\0");
  }
  return h.digest("hex");
}

/** Prune output entries plus the fixed-label inputs from the tree and from main. */
export function buildEntries({ pruned, tree, main }) {
  return [
    ...pruned.map(([p, b]) => [`prune/${p}`, b]),
    ["tree/Dockerfile", tree.dockerfile],
    ["tree/.dockerignore", tree.dockerignore],
    ["tree/turbo.json", tree.turbo],
    ["tree/tsconfig.base.json", tree.tsconfigBase],
    ["main/staging.toml", main.toml],
  ];
}

/** --skip-infer stops turbo from delegating to a repo-local turbo binary in the merged tree. */
export const pruneArgs = (pkg, out) => [
  "--skip-infer",
  "prune",
  pkg,
  "--docker",
  "--out-dir",
  out,
];

export function computeHash({ tree, app, main }) {
  const pkg = PACKAGES[app];
  if (!pkg) throw new Error(`unknown app: ${app}`);
  const out = mkdtempSync(join(tmpdir(), "input-hash-"));
  try {
    execFileSync(process.env.TURBO_BIN || "turbo", pruneArgs(pkg, out), {
      cwd: tree,
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        TURBO_TELEMETRY_DISABLED: "1",
        DO_NOT_TRACK: "1",
      },
    });
    const rd = (base, p) => readFileSync(join(base, p));
    return hashFiles(
      buildEntries({
        pruned: listFiles(out),
        tree: {
          dockerfile: rd(tree, `apps/${app}/Dockerfile`),
          dockerignore: rd(tree, ".dockerignore"),
          turbo: rd(tree, "turbo.json"),
          tsconfigBase: rd(tree, "tsconfig.base.json"),
        },
        main: { toml: rd(main, `infra/fly/staging.${app}.toml`) },
      }),
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function parseArgs(argv) {
  const get = (n) => {
    const i = argv.indexOf(n);
    return i < 0 ? undefined : argv[i + 1];
  };
  const a = { tree: get("--tree"), app: get("--app"), main: get("--main") };
  if (!a.tree || !a.app || !a.main)
    throw new Error("usage: --tree <dir> --app <api|web> --main <dir>");
  return a;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  try {
    console.log(computeHash(parseArgs(process.argv.slice(2))));
  } catch (err) {
    const detail = err.stderr ? `\n${err.stderr}` : "";
    console.error(`input-hash: ${err.message}${detail}`);
    process.exit(1);
  }
}
