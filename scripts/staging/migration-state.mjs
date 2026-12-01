// Prints the staging database's migration state as one JSON line. Runs inside the api image.
// Usage: node /tmp/migration-state.mjs  (needs DATABASE_URL, optional STAGED_PRS="<n>:<sha>,...")
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

const MIGRATIONS_DIR = "/repo/packages/db/migrations";

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/** Reads the journal in migrationsDir and hashes each entry's SQL file. */
export function readDeployed(migrationsDir = MIGRATIONS_DIR) {
  const journal = JSON.parse(
    readFileSync(join(migrationsDir, "meta", "_journal.json"), "utf8"),
  );
  return journal.entries.map((e) => ({
    tag: e.tag,
    hash: sha256(readFileSync(join(migrationsDir, `${e.tag}.sql`), "utf8")),
  }));
}

/** Parses "<number>:<sha>,..." into PR numbers. */
export function parseStagedPrs(value) {
  return (value ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number.parseInt(s.split(":")[0], 10))
    .filter(Number.isInteger);
}

async function readApplied() {
  const postgres = createRequire("/repo/packages/db/package.json")("postgres");
  const sql = postgres(process.env.DATABASE_URL, {
    max: 1,
    onnotice: () => {},
    connect_timeout: 10,
  });
  try {
    const rows = await sql`
      select hash, created_at from drizzle.__drizzle_migrations order by created_at`;
    return rows.map((r) => ({
      hash: r.hash,
      created_at: Number(r.created_at),
    }));
  } catch (err) {
    if (err?.code === "42P01" || err?.code === "3F000") return [];
    throw err;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

async function main() {
  const applied = await readApplied();
  const state = {
    applied,
    deployed: readDeployed(),
    stagedPrs: parseStagedPrs(process.env.STAGED_PRS),
  };
  process.stdout.write(`${JSON.stringify(state)}\n`);
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err) => {
    const code = err?.code ? ` (${err.code})` : "";
    console.error(`migration-state failed${code}: ${err?.name ?? "Error"}`);
    process.exitCode = 1;
  });
}
