#!/usr/bin/env node
// Merges drizzle migration journals of main and staged PRs and fixes up "when" values.
// Usage: node scripts/staging/journal.mjs normalize --tree <dir> --state <state.json> --prs <prs.json> [--base <ref>]
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

const MIGRATIONS_DIR = "packages/db/migrations";
const JOURNAL_PATH = `${MIGRATIONS_DIR}/meta/_journal.json`;

export const sha256 = (text) => createHash("sha256").update(text).digest("hex");

/**
 * Builds the merged journal for main plus the given PRs (in merge order).
 * Tags are never renamed; unapplied entries get "when" bumped above the newest applied row.
 * Returns { entries, rejections, orphans, bumps, sqlByTag }; the caller drops rejected PRs and re-runs.
 */
export function normalizeJournal({ mainEntries, mainSqlByTag, prs, state }) {
  // pr.changedTags (optional) lists tags whose .sql the PR changed since its merge-base with main.
  if (!state) {
    throw new Error("migration state is required to normalize the journal");
  }
  const applied = new Set(state.applied.map((a) => a.hash));
  const deployedHash = new Map(state.deployed.map((d) => [d.tag, d.hash]));
  const newestApplied = state.applied.reduce(
    (max, a) => Math.max(max, Number(a.created_at)),
    -Infinity,
  );
  const editedAfterStaging = (tag, sql) => {
    const deployed = deployedHash.get(tag);
    return (
      deployed !== undefined &&
      applied.has(deployed) &&
      sha256(sql) !== deployed
    );
  };

  const merged = []; // { entry, sql, pr }
  const placed = new Map(); // tag -> { sql, pr }
  for (const e of mainEntries) {
    const sql = mainSqlByTag[e.tag];
    if (sql === undefined) throw new Error(`main has no SQL for ${e.tag}`);
    if (editedAfterStaging(e.tag, sql)) {
      throw new Error(
        `main migration ${e.tag} differs from what staging applied`,
      );
    }
    merged.push({ entry: { ...e }, sql, pr: null });
    placed.set(e.tag, { sql, pr: null });
  }

  const rejections = [];
  for (const pr of prs) {
    const additions = [];
    const edits = [];
    let reason = null;
    for (const e of pr.entries) {
      const sql = pr.sqlByTag[e.tag];
      if (sql === undefined)
        throw new Error(`PR #${pr.number} has no SQL for ${e.tag}`);
      const prior = placed.get(e.tag);
      if (prior && prior.sql === sql) continue; // on main, or stacked on an earlier PR
      // A PR that did not touch main's migration is only behind main, so main's SQL wins.
      if (
        prior &&
        prior.pr === null &&
        pr.changedTags &&
        !pr.changedTags.includes(e.tag)
      )
        continue;
      if (editedAfterStaging(e.tag, sql)) {
        reason = `migration ${e.tag} edited after staging`;
        break;
      }
      if (prior && prior.pr !== null) {
        reason = `migration ${e.tag} collides with #${prior.pr}`;
        break;
      }
      if (prior)
        edits.push({ entry: e, sql }); // unapplied edit of a main migration
      else additions.push({ entry: { ...e }, sql, pr: pr.number });
    }
    if (reason) {
      rejections.push({ number: pr.number, reason });
      continue;
    }
    for (const ed of edits) {
      const slot = merged.find((m) => m.entry.tag === ed.entry.tag);
      slot.sql = ed.sql;
      slot.pr = pr.number;
      placed.set(ed.entry.tag, { sql: ed.sql, pr: pr.number });
    }
    for (const a of additions) {
      merged.push(a);
      placed.set(a.entry.tag, { sql: a.sql, pr: pr.number });
    }
  }

  const bumps = [];
  let prev = newestApplied;
  const entries = merged.map((m, i) => {
    const entry = { ...m.entry, idx: i };
    if (!applied.has(sha256(m.sql))) {
      if (!(entry.when > prev)) {
        const to = Number.isFinite(prev) ? prev + 1 : entry.when;
        bumps.push({ tag: entry.tag, from: entry.when, to });
        entry.when = to;
      }
      prev = entry.when;
    }
    return entry;
  });

  const mergedHashes = new Set(merged.map((m) => sha256(m.sql)));
  const orphans = [...applied]
    .filter((hash) => !mergedHashes.has(hash))
    .map((hash) => ({
      hash,
      tag: state.deployed.find((d) => d.hash === hash)?.tag ?? null,
    }));

  const sqlByTag = Object.fromEntries(merged.map((m) => [m.entry.tag, m.sql]));
  validate(entries, sqlByTag, applied, newestApplied);
  return { entries, rejections, orphans, bumps, sqlByTag };
}

function validate(entries, sqlByTag, applied, newestApplied) {
  const tags = new Set();
  let prev = newestApplied;
  entries.forEach((e, i) => {
    if (e.idx !== i) throw new Error(`entry ${i} has idx ${e.idx}`);
    if (tags.has(e.tag)) throw new Error(`duplicate tag ${e.tag}`);
    tags.add(e.tag);
    if (!applied.has(sha256(sqlByTag[e.tag]))) {
      if (!(e.when > prev)) {
        throw new Error(`${e.tag} when ${e.when} is not greater than ${prev}`);
      }
      prev = e.when;
    }
  });
}

const git = (dir, args) =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "pipe"],
  });

function readSide(dir, ref) {
  let journal;
  try {
    journal = JSON.parse(git(dir, ["show", `${ref}:${JOURNAL_PATH}`]));
  } catch (err) {
    throw new Error(
      `cannot read journal at ${ref}: ${String(err.stderr ?? err.message).trim()}`,
    );
  }
  const sqlByTag = {};
  for (const e of journal.entries) {
    try {
      sqlByTag[e.tag] = git(dir, [
        "show",
        `${ref}:${MIGRATIONS_DIR}/${e.tag}.sql`,
      ]);
    } catch (err) {
      throw new Error(
        `cannot read ${e.tag}.sql at ${ref}: ${String(err.stderr ?? err.message).trim()}`,
      );
    }
  }
  return { journal, sqlByTag };
}

/** Tags of migration .sql files the ref changed relative to its merge-base with base. */
function changedTags(dir, base, ref) {
  const mb = git(dir, ["merge-base", base, ref]).trim();
  return git(dir, ["diff", "--name-only", mb, ref, "--", MIGRATIONS_DIR])
    .split("\n")
    .filter((f) => f.endsWith(".sql"))
    .map((f) => f.slice(f.lastIndexOf("/") + 1, -".sql".length));
}

function arg(argv, name, fallback) {
  const i = argv.indexOf(name);
  if (i < 0) {
    if (fallback !== undefined) return fallback;
    throw new Error(`${name} is required`);
  }
  return argv[i + 1];
}

export function runNormalize(argv) {
  const tree = arg(argv, "--tree");
  const state = JSON.parse(readFileSync(arg(argv, "--state"), "utf8"));
  const prRefs = JSON.parse(readFileSync(arg(argv, "--prs"), "utf8"));
  const baseRef = arg(argv, "--base", "origin/main");
  const base = readSide(tree, baseRef);
  const prs = prRefs.map(({ number, ref }) => {
    const side = readSide(tree, ref);
    return {
      number,
      entries: side.journal.entries,
      sqlByTag: side.sqlByTag,
      changedTags: changedTags(tree, baseRef, ref),
    };
  });
  const result = normalizeJournal({
    mainEntries: base.journal.entries,
    mainSqlByTag: base.sqlByTag,
    prs,
    state,
  });
  const { rejections, orphans, bumps } = result;
  if (rejections.length === 0) {
    const out = { ...base.journal, entries: result.entries };
    const journalFile = join(tree, JOURNAL_PATH);
    mkdirSync(dirname(journalFile), { recursive: true });
    writeFileSync(journalFile, `${JSON.stringify(out, null, 2)}\n`);
    for (const [tag, sql] of Object.entries(result.sqlByTag)) {
      writeFileSync(join(tree, MIGRATIONS_DIR, `${tag}.sql`), sql);
    }
  }
  return { ok: rejections.length === 0, rejections, orphans, bumps };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    if (process.argv[2] !== "normalize")
      throw new Error("usage: journal.mjs normalize ...");
    console.log(JSON.stringify(runNormalize(process.argv.slice(3))));
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  }
}
