#!/usr/bin/env node
// Fails when drizzle snapshots break their chain or drift from the schema.
// Usage: node scripts/check-migration-snapshots.mjs  (needs installed deps, no database)
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const MIGRATIONS_PATH = "packages/db/migrations";
const GENERATE = "pnpm --filter @greenroom/db generate";
const GENERATE_TIMEOUT_MS = 120_000;

const snapshotFileName = (tag) => `${tag.split("_")[0]}_snapshot.json`;

/**
 * Walks the journal in idx order; `readSnapshot` returns a tag's parsed snapshot or null.
 * drizzle-kit diffs against the last file by name, so each of `metaFiles` needs an entry.
 * Returns a list of human-readable problems; an empty list means the chain is intact.
 */
export function checkSnapshotChain(entries, readSnapshot, metaFiles = []) {
  const problems = [];
  let previous = null;
  for (const { tag } of [...entries].sort((a, b) => a.idx - b.idx)) {
    let snapshot = null;
    try {
      snapshot = readSnapshot(tag);
      if (!snapshot) {
        problems.push(`migration ${tag} has no snapshot in migrations/meta`);
      }
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      problems.push(
        `migration ${tag} has invalid JSON in migrations/meta/${snapshotFileName(tag)}: ${error.message}`,
      );
    }
    if (snapshot && previous && snapshot.prevId !== previous.snapshot.id) {
      problems.push(
        `migration ${tag} has snapshot prevId ${snapshot.prevId}, expected ${previous.snapshot.id} (the id of ${previous.tag})`,
      );
    }
    previous = snapshot ? { tag, snapshot } : null;
  }
  const journaled = new Set(entries.map(({ tag }) => snapshotFileName(tag)));
  for (const file of metaFiles) {
    if (file.endsWith("_snapshot.json") && !journaled.has(file)) {
      problems.push(`migrations/meta/${file} has no journal entry`);
    }
  }
  return problems;
}

/**
 * Judges a `generate` run. drizzle-kit exits 0 both after writing files and after
 * failing on an interactive prompt, so only its "No schema changes" line is success.
 */
export function checkGenerateResult({ status, output, changes }) {
  const problems = [];
  if (status !== 0) {
    problems.push(`\`${GENERATE}\` failed or timed out (exit ${status})`);
  } else if (!changes.trim() && !output.includes("No schema changes")) {
    problems.push(
      `\`${GENERATE}\` did not report "No schema changes" (a suspected rename needs an interactive answer)`,
    );
  }
  if (changes.trim()) {
    problems.push(
      `uncommitted changes under ${MIGRATIONS_PATH} after generate:\n${changes.trimEnd()}`,
    );
  }
  return problems;
}

export const FIX_HINT = `How to fix:
  - Missing, invalid, unlinked or unjournaled snapshot: repair migrations/meta
    (resolve conflict markers, restore the missing file or entry, delete a stray snapshot).
  - Schema changed without a migration: run \`${GENERATE}\` in a terminal
    (it asks about renames) and commit the new .sql file, snapshot and journal entry.
  - An existing migration already makes the change (a merge left the latest snapshot stale):
    do not commit a duplicate migration. Repair the snapshot in migrations/meta instead.
  Never rename, regenerate or edit a migration that is already applied to staging or prod.`;

function readSnapshotFile(metaDir, tag) {
  const path = resolve(metaDir, snapshotFileName(tag));
  return existsSync(path) ? JSON.parse(readFileSync(path, "utf8")) : null;
}

function runGenerate(cwd) {
  const [command, ...args] = GENERATE.split(" ");
  // Piped stdio keeps drizzle-kit from waiting on a prompt, even in a terminal.
  const result = spawnSync(command, args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: GENERATE_TIMEOUT_MS,
  });
  const output = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  console.log(output.trimEnd());
  const changes = execFileSync(
    "git",
    ["status", "--porcelain", "--untracked-files=all", "--", MIGRATIONS_PATH],
    { cwd, encoding: "utf8" },
  );
  return { status: result.error ? null : result.status, output, changes };
}

function main() {
  const cwd = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const metaDir = resolve(cwd, MIGRATIONS_PATH, "meta");
  const journal = JSON.parse(
    readFileSync(resolve(metaDir, "_journal.json"), "utf8"),
  );
  // A broken chain is reported alone: generate is only meaningful on an intact one.
  let problems = checkSnapshotChain(
    journal.entries,
    (tag) => readSnapshotFile(metaDir, tag),
    readdirSync(metaDir),
  );
  if (problems.length === 0) {
    problems = checkGenerateResult(runGenerate(cwd));
  }
  if (problems.length === 0) {
    console.log("migration snapshots OK");
    return 0;
  }
  console.error("Migration snapshot check failed:\n");
  for (const p of problems) console.error(`  - ${p}`);
  console.error(`\n${FIX_HINT}`);
  return 1;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = main();
}
