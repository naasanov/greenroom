#!/usr/bin/env node
// Builds staging as main plus every staged PR and deploys it to Fly. See .github/workflows/staging.yml.
// Usage: node scripts/staging/deploy.mjs [--dry-run --state <file>] [--main-dir <dir>] [--repo <owner/name>]
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { rest, graphql } from "./github.mjs";
import {
  fetchOpenPrs,
  fetchStagingStatus,
  fetchStatuses,
  selectStaged,
} from "./staged-set.mjs";
import {
  postStatus,
  descriptions,
  conflictReason,
  runUrl,
  truncate,
} from "./status.mjs";
import { sha256 } from "./journal.mjs";

const MIGRATIONS = "packages/db/migrations";
const APPS = ["api", "web"];
const PROD_APPS = ["greenroom-fyi-api", "greenroom-web"];
const API_URL = "https://api.staging.greenroom.fyi";
const WEB_URL = "https://staging.greenroom.fyi";

// ---------- pure helpers ----------

/** A migration file conflict that journal.mjs regenerates, so keeping ours is safe. */
export function isResolvableMigrationConflict(file, existsOnMain) {
  if (!file.startsWith(`${MIGRATIONS}/`)) return false;
  const rel = file.slice(MIGRATIONS.length + 1);
  if (rel === "meta/_journal.json") return true;
  if (/^meta\/[^/]+_snapshot\.json$/.test(rel)) return true;
  return rel.endsWith(".sql") && !rel.includes("/") && !existsOnMain(file);
}

/** sources: [{ label, files }] in merge order (main first). Returns the first overlapping source. */
export function attributeConflict(conflicted, sources) {
  for (const s of sources) {
    const files = conflicted.filter((f) => s.files.includes(f));
    if (files.length > 0) return { label: s.label, files };
  }
  return null;
}

/** Extracts the input hash from an ImageRef tag like registry/app:h-abc123, else null. */
export function hashFromImageRef(ref) {
  const tag = String(ref ?? "").slice(String(ref ?? "").lastIndexOf(":") + 1);
  const m = /^h-([0-9a-f]+)$/.exec(tag);
  return m ? m[1] : null;
}

/** Newest complete release of `flyctl releases --image --json` output. */
export function currentRelease(releases) {
  const complete = (Array.isArray(releases) ? releases : [])
    .filter((r) => r.Status === "complete")
    .sort((a, b) => (b.Version ?? 0) - (a.Version ?? 0));
  const ref = complete[0]?.ImageRef ?? null;
  return { imageRef: ref, hash: ref ? hashFromImageRef(ref) : null };
}

export const formatStagedPrs = (prs) =>
  prs.map((p) => `${p.number}:${p.headRefOid}`).join(",");

export const needsDeploy = (hash, current) => hash === null || hash !== current;

/** First failed attempt with newly staged PRs in the set retries without them. */
export function decideFailure({ attempt, changedMerged, kind }) {
  if (attempt === 1 && changedMerged.length > 0) {
    return { action: "retry", drop: changedMerged, reason: `failed: ${kind}` };
  }
  return { action: "fail", reason: `failed: ${kind}` };
}

/** Only heads with no staging status yet get a "deploying" mark. */
export const needsPending = (status) => !status;

/** Heads that were never live: no status or a pending one at run start. */
export function neverLivePrs(included, statuses) {
  return new Set(
    included
      .filter((p) => {
        const st = statuses.get(p.headRefOid);
        return !st || st.state === "pending";
      })
      .map((p) => p.number),
  );
}

/** PRs a failed attempt drops: unfinished heads, or PRs absent from the previous deployed set. */
export function changedPrs(included, statuses, previous) {
  const prev = new Set(previous ?? []);
  return new Set(
    included
      .filter((p) => {
        const st = statuses.get(p.headRefOid);
        return (
          !st ||
          st.state === "pending" ||
          st.state === "error" ||
          !prev.has(p.number)
        );
      })
      .map((p) => p.number),
  );
}

/** previous/merged/staged are PR number collections. gone PRs own orphans; dropped ones are still staged. */
export function orphanCandidates({ previous, merged, staged }) {
  const mergedSet = new Set(merged);
  const stagedSet = new Set(staged);
  const left = [...new Set(previous)].filter((n) => !mergedSet.has(n));
  return {
    gone: left.filter((n) => !stagedSet.has(n)),
    dropped: left.filter((n) => stagedSet.has(n)),
  };
}

/** Adds the applied-migration note to a failure description when it fits. */
export function appendMigrationNote(description, tag) {
  const note = ` (migration ${tag} stays applied)`;
  return description.length + note.length <= 140
    ? description + note
    : description;
}

const PROD_UNREACHABLE =
  /unauthori[sz]ed|not authori[sz]ed|forbidden|permission|could not find|not found|no access/i;

/** Classifies `flyctl status` on a prod app: reachable, unreachable (denied) or unknown. */
export function classifyProdProbe({ ok, output }) {
  if (ok) return { kind: "reachable", line: null };
  const line = String(output ?? "")
    .split("\n")
    .find((l) => PROD_UNREACHABLE.test(l));
  return line
    ? { kind: "unreachable", line: line.trim().slice(0, 200) }
    : { kind: "unknown", line: null };
}

/** First line of an error message, truncated, never a full command line. */
export function errLine(err) {
  const first = String(err?.message ?? err).split("\n")[0];
  const text = /^Command failed:/.test(first)
    ? `command failed${err?.status != null ? ` (exit ${err.status})` : ""}`
    : first;
  return text.slice(0, 300);
}

/** entries: [{ sha, status }]. Heads whose pending staging status belongs to this run. */
export const cancelledTargets = (entries, url) =>
  entries
    .filter(
      (e) =>
        e.status?.state === "pending" &&
        url !== undefined &&
        e.status.target_url === url,
    )
    .map((e) => e.sha);

export const orphanMarker = (tag) => `<!-- staging-orphan-migration:${tag} -->`;

export const orphanComment = (tag, n) =>
  `${orphanMarker(tag)}\nMigration \`${tag}\` from #${n} was applied to the staging database, but #${n} is no longer staged. The staging database must be fixed by hand (the migration is not part of the deployed code).`;

// ---------- process helpers ----------

const log = (...a) => console.log(...a);

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "pipe"],
    ...opts,
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function retry(fn, { tries, delayMs }) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      await sleep(delayMs);
    }
  }
  throw last;
}

// ---------- context ----------

function parseArgs(argv) {
  const get = (name) => {
    const i = argv.indexOf(name);
    return i < 0 ? undefined : argv[i + 1];
  };
  const here = dirname(fileURLToPath(import.meta.url));
  const opts = {
    dryRun: argv.includes("--dry-run"),
    stateFile: get("--state"),
    mainDir: resolve(get("--main-dir") ?? join(here, "..", "..")),
    repo:
      get("--repo") ?? process.env.GITHUB_REPOSITORY ?? "naasanov/greenroom",
  };
  if (opts.dryRun && !opts.stateFile)
    throw new Error("--dry-run needs --state <file>");
  return opts;
}

class Run {
  constructor(opts) {
    this.o = opts;
    this.summary = {
      merged: [],
      skipped: [],
      rejected: [],
      bumps: [],
      deployed: [],
      notDeployed: [],
      orphans: [],
      notes: [],
    };
    this.pendingPrs = [];
    this.everMerged = new Set();
    this.appliedTags = new Map();
    this.tmp = mkdtempSync(
      join(process.env.RUNNER_TEMP ?? tmpdir(), "staging-"),
    );
    this.merged = join(this.tmp, "merged");
    this.mainGit = (args) => run("git", ["-C", opts.mainDir, ...args]).trim();
  }

  mergedGit(args, opts) {
    return run(
      "git",
      [
        "-C",
        this.merged,
        "-c",
        "user.name=staging",
        "-c",
        "user.email=staging@greenroom.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      opts,
    ).trim();
  }

  cleanup() {
    try {
      this.mainGit(["worktree", "remove", "--force", this.merged]);
    } catch {}
    try {
      this.mainGit(["worktree", "prune"]);
    } catch {}
    rmSync(this.tmp, { recursive: true, force: true });
  }

  // ----- statuses (no-ops in dry run; skipped when the PR head moved) -----
  async setPrStatus(pr, state, description) {
    if (this.o.dryRun) return;
    try {
      const cur = await rest("GET", `/repos/${this.o.repo}/pulls/${pr.number}`);
      if (cur.head.sha !== pr.headRefOid) {
        log(`#${pr.number} head moved; not posting status`);
        return;
      }
      const tag = this.appliedTags.get(pr.number);
      const text =
        state === "failure" && tag
          ? appendMigrationNote(description, tag)
          : description;
      await postStatus(this.o.repo, pr.headRefOid, state, text);
    } catch (err) {
      log(`warning: status for #${pr.number} failed: ${errLine(err)}`);
    }
  }

  // A main SHA that is already live keeps its success: the rollback restored it.
  async setMainStatus(state, description) {
    if (this.o.dryRun) return;
    if (state !== "success" && state !== "pending" && this.mainWasLive) {
      log(`main stays live; not posting ${state}: ${description}`);
      return;
    }
    try {
      await postStatus(this.o.repo, this.mainSha, state, description);
    } catch (err) {
      log(`warning: main status failed: ${errLine(err)}`);
    }
  }

  // ----- step 3: merged tree -----
  buildMergedTree(candidates) {
    try {
      this.mainGit(["worktree", "remove", "--force", this.merged]);
    } catch {}
    this.mainGit(["worktree", "add", "--detach", this.merged, this.mainSha]);
    const merged = [];
    const skipped = [];
    const sources = [
      {
        label: "main",
        compute: (pr) =>
          this.diffNames(
            this.mainGit(["merge-base", this.mainSha, pr.headRefOid]),
            this.mainSha,
          ),
      },
    ];
    for (const pr of candidates) {
      const r = this.mergeOne(pr, merged, sources);
      if (r.ok) {
        merged.push(pr);
        sources.push({
          label: `#${pr.number}`,
          compute: () => this.diffNames(`${this.mainSha}`, pr.headRefOid, true),
        });
      } else {
        skipped.push({ pr, reason: r.reason });
      }
    }
    return { merged, skipped };
  }

  diffNames(a, b, threeDot = false) {
    const out = this.mergedGit([
      "diff",
      "--name-only",
      threeDot ? `${a}...${b}` : `${a}..${b}`,
    ]);
    return out.split("\n").filter(Boolean);
  }

  fetchHead(pr) {
    try {
      this.mainGit(["fetch", "--no-tags", "origin", pr.headRefOid]);
    } catch {
      this.mainGit([
        "fetch",
        "--no-tags",
        "origin",
        `refs/pull/${pr.number}/head`,
      ]);
    }
    if (
      this.mainGit(["rev-parse", `${pr.headRefOid}^{commit}`]) !== pr.headRefOid
    ) {
      throw new Error("fetched SHA does not match headRefOid");
    }
  }

  mergeOne(pr, mergedSoFar, sources) {
    try {
      this.fetchHead(pr);
    } catch (err) {
      return {
        ok: false,
        reason: truncate(`skipped: could not fetch head (${errLine(err)})`),
      };
    }
    try {
      this.mergedGit([
        "merge",
        "--no-edit",
        "--no-ff",
        "-m",
        `Merge #${pr.number}`,
        pr.headRefOid,
      ]);
      return { ok: true };
    } catch {
      const files = this.mergedGit(["diff", "--name-only", "--diff-filter=U"])
        .split("\n")
        .filter(Boolean);
      const existsOnMain = (f) => {
        try {
          this.mergedGit(["cat-file", "-e", `${this.mainSha}:${f}`]);
          return true;
        } catch {
          return false;
        }
      };
      if (
        files.length > 0 &&
        files.every((f) => isResolvableMigrationConflict(f, existsOnMain))
      ) {
        for (const f of files) {
          let inOurs = true;
          try {
            this.mergedGit(["cat-file", "-e", `:2:${f}`]);
          } catch {
            inOurs = false;
          }
          if (inOurs) {
            this.mergedGit(["checkout", "--ours", "--", f]);
            this.mergedGit(["add", "--", f]);
          } else {
            this.mergedGit(["rm", "-f", "--", f]);
          }
        }
        this.mergedGit(["commit", "--no-edit"]);
        return { ok: true };
      }
      try {
        this.mergedGit(["merge", "--abort"]);
      } catch {}
      const evaluated = sources.map((s) => ({
        label: s.label,
        files: s.compute(pr),
      }));
      const hit = attributeConflict(files, evaluated);
      const reason = hit
        ? `skipped: ${conflictReason(hit.label, hit.files)}`
        : `skipped: conflicts with an earlier change in ${files.join(", ") || "unknown files"}`;
      return {
        ok: false,
        reason: descriptions.skipped(reason.replace(/^skipped: /, "")),
      };
    }
  }

  // ----- step 4 -----
  async wakeApi() {
    for (let i = 0; i < 5; i++) {
      try {
        const res = await fetch(`${API_URL}/health`, {
          signal: AbortSignal.timeout(20000),
        });
        if (res.ok) return;
      } catch {}
      await sleep(5000);
    }
  }

  async readState() {
    if (this.o.dryRun)
      return JSON.parse(readFileSync(this.o.stateFile, "utf8"));
    await this.wakeApi();
    const b64 = readFileSync(
      join(this.o.mainDir, "scripts/staging/migration-state.mjs"),
    ).toString("base64");
    const cmd = `sh -c 'echo ${b64} | base64 -d > /tmp/migration-state.mjs && node /tmp/migration-state.mjs'`;
    return retry(
      async () => {
        const out = run(
          "flyctl",
          ["ssh", "console", "--app", "greenroom-staging-api", "-C", cmd],
          { timeout: 120000 },
        );
        const line = out
          .split("\n")
          .reverse()
          .find((l) => l.trim().startsWith("{"));
        if (!line) throw new Error("no JSON in migration state output");
        return JSON.parse(line);
      },
      { tries: 3, delayMs: 10000 },
    );
  }

  // ----- step 5 -----
  normalize(merged, state) {
    const prsFile = join(this.tmp, "prs.json");
    const stateFile = join(this.tmp, "state.json");
    writeFileSync(
      prsFile,
      JSON.stringify(
        merged.map((p) => ({ number: p.number, ref: p.headRefOid })),
      ),
    );
    writeFileSync(stateFile, JSON.stringify(state));
    const out = run("node", [
      join(this.o.mainDir, "scripts/staging/journal.mjs"),
      "normalize",
      "--tree",
      this.merged,
      "--state",
      stateFile,
      "--prs",
      prsFile,
      "--base",
      this.mainSha,
    ]);
    return JSON.parse(out.trim().split("\n").pop());
  }

  commitNormalized() {
    this.mergedGit(["add", "-A", MIGRATIONS]);
    try {
      this.mergedGit(["diff", "--cached", "--quiet"]);
    } catch {
      this.mergedGit(["commit", "-m", "Normalize migration journal"]);
    }
    return this.mergedGit(["rev-parse", "HEAD"]);
  }

  // ----- step 6 -----
  async prFiles(n) {
    const files = [];
    for (let page = 1; page <= 10; page++) {
      const batch = await rest(
        "GET",
        `/repos/${this.o.repo}/pulls/${n}/files?per_page=100&page=${page}`,
      );
      files.push(...batch.map((f) => f.filename));
      if (batch.length < 100) break;
    }
    return files;
  }

  // Only PRs that left the staged set own orphans; dropped but still staged PRs get a note.
  async handleOrphans(orphans, state, merged) {
    const previous = [...(state.stagedPrs ?? []), ...this.everMerged];
    const { gone, dropped } = orphanCandidates({
      previous,
      merged: merged.map((p) => p.number),
      staged: this.stagedNow,
    });
    for (const o of orphans) {
      if (!o.tag) {
        log(
          `warning: applied migration ${o.hash.slice(0, 12)} has no known tag`,
        );
        this.summary.orphans.push(`${o.hash.slice(0, 12)} (no tag)`);
        continue;
      }
      const owns = async (n) => {
        try {
          return (await this.prFiles(n)).includes(`${MIGRATIONS}/${o.tag}.sql`);
        } catch (err) {
          log(`warning: could not read files of #${n}: ${errLine(err)}`);
          return false;
        }
      };
      const owners = [];
      for (const n of gone) if (await owns(n)) owners.push(n);
      for (const n of dropped) {
        if (!(await owns(n))) continue;
        this.appliedTags.set(n, o.tag);
        this.summary.notes.push(
          `migration ${o.tag} from #${n} stays applied while #${n} is not in the staged build`,
        );
      }
      if (owners.length === 0) {
        if (!dropped.some((n) => this.appliedTags.get(n) === o.tag)) {
          log(`warning: orphan migration ${o.tag} has no attributable PR`);
          this.summary.orphans.push(`${o.tag} (no attributable PR)`);
        }
        continue;
      }
      for (const n of owners) {
        this.summary.orphans.push(`${o.tag} from #${n}`);
        if (this.o.dryRun) continue;
        try {
          await this.flagOrphan(o.tag, n);
        } catch (err) {
          log(
            `warning: flagging orphan ${o.tag} for #${n} failed: ${errLine(err)}`,
          );
        }
      }
    }
  }

  async flagOrphan(tag, n) {
    const [owner, name] = this.o.repo.split("/");
    const data = await graphql(
      `
        query ($owner: String!, $name: String!, $n: Int!) {
          repository(owner: $owner, name: $name) {
            pullRequest(number: $n) {
              closingIssuesReferences(first: 20) {
                nodes {
                  number
                }
              }
            }
          }
        }
      `,
      { owner, name, n },
    );
    for (const issue of data.repository.pullRequest.closingIssuesReferences
      .nodes) {
      await rest(
        "POST",
        `/repos/${this.o.repo}/issues/${issue.number}/labels`,
        { labels: ["factory:needs-human"] },
      );
      const comments = await rest(
        "GET",
        `/repos/${this.o.repo}/issues/${issue.number}/comments?per_page=100`,
      );
      if (comments.some((c) => String(c.body).includes(orphanMarker(tag))))
        continue;
      await rest(
        "POST",
        `/repos/${this.o.repo}/issues/${issue.number}/comments`,
        { body: orphanComment(tag, n) },
      );
    }
  }

  // ----- steps 7-9 -----
  // Fails closed: only a clear access denial counts as unreachable; anything else retries then aborts.
  async guardProd() {
    for (const app of PROD_APPS) {
      let verdict;
      for (let i = 0; i < 3; i++) {
        let probe;
        try {
          run("flyctl", ["status", "--app", app, "--json"]);
          probe = { ok: true };
        } catch (err) {
          probe = {
            ok: false,
            output: `${err.stdout ?? ""}\n${err.stderr ?? ""}`,
          };
        }
        verdict = classifyProdProbe(probe);
        if (verdict.kind !== "unknown") break;
        if (i < 2) await sleep(3000);
      }
      if (verdict.kind === "reachable")
        throw new Error(
          `the Fly token can reach production app ${app}; refusing to deploy`,
        );
      if (verdict.kind === "unknown")
        throw new Error(
          `could not confirm the Fly token is denied for ${app}; refusing to deploy`,
        );
      log(`prod app ${app} not reachable with this token: ${verdict.line}`);
    }
  }

  installTomls() {
    mkdirSync(join(this.merged, "infra/fly"), { recursive: true });
    for (const app of APPS) {
      const f = `infra/fly/staging.${app}.toml`;
      copyFileSync(join(this.o.mainDir, f), join(this.merged, f));
    }
  }

  inputHash(app) {
    try {
      const out = run(
        "node",
        [
          join(this.o.mainDir, "scripts/staging/input-hash.mjs"),
          "--tree",
          this.merged,
          "--app",
          app,
          "--main",
          this.o.mainDir,
        ],
        { cwd: this.o.mainDir },
      );
      const h = out.trim().split("\n").pop().trim();
      return /^[0-9a-f]+$/.test(h) ? h : null;
    } catch (err) {
      log(`input hash for ${app} unavailable: ${errLine(err)}`);
      return null;
    }
  }

  currentRelease(app) {
    try {
      const out = run(
        "flyctl",
        ["releases", "--app", `greenroom-staging-${app}`, "--image", "--json"],
        { timeout: 60000 },
      );
      return currentRelease(JSON.parse(out));
    } catch (err) {
      log(`could not read releases for ${app}: ${errLine(err)}`);
      return { imageRef: null, hash: null };
    }
  }

  deployApp(app, hash, buildSha, merged) {
    const args = [
      "deploy",
      ".",
      "--app",
      `greenroom-staging-${app}`,
      "--config",
      `infra/fly/staging.${app}.toml`,
      "--dockerfile",
      `apps/${app}/Dockerfile`,
      "--remote-only",
      "--wait-timeout",
      "10m",
      "--build-arg",
      `BUILD_SHA=${buildSha}`,
      "--build-arg",
      `STAGED_PRS=${formatStagedPrs(merged)}`,
    ];
    if (hash) args.push("--image-label", `h-${hash}`);
    execFileSync("flyctl", args, { cwd: this.merged, stdio: "inherit" });
  }

  rollback(app, imageRef) {
    if (!imageRef) {
      log(`warning: no previous image recorded for ${app}; cannot roll back`);
      return;
    }
    try {
      execFileSync(
        "flyctl",
        [
          "deploy",
          ".",
          "--app",
          `greenroom-staging-${app}`,
          "--config",
          `infra/fly/staging.${app}.toml`,
          "--image",
          imageRef,
          "--wait-timeout",
          "10m",
        ],
        { cwd: this.merged, stdio: "inherit" },
      );
    } catch (err) {
      log(`warning: rollback of ${app} failed: ${errLine(err)}`);
    }
  }

  // ----- step 10 -----
  async checkHealth() {
    await retry(
      async () => {
        const res = await fetch(`${API_URL}/health`, {
          signal: AbortSignal.timeout(10000),
        });
        const body = await res.json();
        if (!res.ok || body.status !== "ok") throw new Error("api unhealthy");
      },
      { tries: 10, delayMs: 9000 },
    );
    await retry(
      async () => {
        const res = await fetch(`${WEB_URL}/`, {
          redirect: "follow",
          signal: AbortSignal.timeout(10000),
        });
        if (res.status !== 200) throw new Error(`web status ${res.status}`);
      },
      { tries: 10, delayMs: 9000 },
    );
  }

  async checkMigrations() {
    const state = await this.readState();
    const applied = new Set(state.applied.map((a) => a.hash));
    const journal = JSON.parse(
      readFileSync(join(this.merged, MIGRATIONS, "meta/_journal.json"), "utf8"),
    );
    const missing = journal.entries
      .filter(
        (e) =>
          !applied.has(
            sha256(
              readFileSync(
                join(this.merged, MIGRATIONS, `${e.tag}.sql`),
                "utf8",
              ),
            ),
          ),
      )
      .map((e) => e.tag);
    if (missing.length > 0)
      throw new Error(`migrations not applied: ${missing.join(", ")}`);
  }

  writeSummary() {
    const s = this.summary;
    const list = (a) =>
      a.length ? a.map((x) => `- ${x}`).join("\n") : "- none";
    const md = `## Staging deploy\n\nBuild: \`${this.buildSha ?? "n/a"}\` on main \`${this.mainSha}\`\n\n### Merged PRs\n${list(s.merged)}\n\n### Skipped\n${list(s.skipped)}\n\n### Rejected\n${list(s.rejected)}\n\n### Journal bumps\n${list(s.bumps)}\n\n### Apps deployed\n${list(s.deployed)}\n\n### Apps unchanged\n${list(s.notDeployed)}\n\n### Orphan migrations\n${list(s.orphans)}\n\n### Notes\n${list(s.notes)}\n`;
    if (process.env.GITHUB_STEP_SUMMARY)
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, md);
  }
}

// ---------- orchestration ----------

async function attempt(r, attemptNo, candidates, changed, state0) {
  const s = r.summary;
  s.merged = [];
  s.skipped = [];
  s.bumps = [];
  s.deployed = [];
  s.notDeployed = [];
  s.orphans = [];
  let pool = candidates;
  let built;
  let norm;
  for (let i = 0; i <= candidates.length; i++) {
    built = r.buildMergedTree(pool);
    norm = r.normalize(built.merged, state0);
    if (norm.rejections.length === 0) break;
    for (const rej of norm.rejections) {
      const pr = built.merged.find((p) => p.number === rej.number);
      s.rejected.push(`#${rej.number}: ${rej.reason}`);
      await r.setPrStatus(pr, "failure", descriptions.failed(rej.reason));
    }
    const drop = new Set(norm.rejections.map((x) => x.number));
    pool = pool.filter((p) => !drop.has(p.number));
  }
  if (norm.rejections.length > 0)
    throw new Error("could not build a merged tree");
  const { merged, skipped } = built;
  const buildSha = r.commitNormalized();
  r.buildSha = buildSha;
  s.merged = merged.map((p) => `#${p.number} ${p.title}`);
  s.skipped = skipped.map((x) => `#${x.pr.number}: ${x.reason}`);
  s.bumps = norm.bumps.map((b) => `${b.tag}: ${b.from} -> ${b.to}`);

  await r.handleOrphans(norm.orphans, state0, merged);
  for (const p of merged) r.everMerged.add(p.number);
  const changedMerged = merged
    .filter((p) => changed.has(p.number))
    .map((p) => p.number);

  if (!r.o.dryRun) {
    await r.guardProd();
  }
  r.installTomls();

  const plan = {};
  for (const app of APPS) {
    const hash = r.inputHash(app);
    const cur =
      r.o.dryRun && !process.env.STAGING_DRY_RELEASES
        ? { imageRef: null, hash: null }
        : r.currentRelease(app);
    plan[app] = {
      hash,
      currentHash: cur.hash,
      previousImage: cur.imageRef ? "recorded" : null,
      deploy: needsDeploy(hash, cur.hash),
    };
    plan[app]._ref = cur.imageRef;
  }
  if (r.o.dryRun) {
    return {
      dryRun: true,
      mainSha: r.mainSha,
      buildSha,
      merged: merged.map((p) => p.number),
      skipped: s.skipped,
      rejected: s.rejected,
      bumps: norm.bumps,
      orphans: s.orphans,
      apps: Object.fromEntries(
        APPS.map((a) => [a, { hash: plan[a].hash, deploy: plan[a].deploy }]),
      ),
    };
  }

  const attempted = [];
  let failKind = null;
  try {
    for (const app of APPS) {
      if (!plan[app].deploy) {
        s.notDeployed.push(app);
        continue;
      }
      attempted.push(app);
      try {
        r.deployApp(app, plan[app].hash, buildSha, merged);
      } catch {
        failKind = "build";
        throw new Error(`deploy of ${app} failed`);
      }
      s.deployed.push(app);
    }
    try {
      await r.checkHealth();
    } catch {
      failKind = "health check";
      throw new Error("health check failed");
    }
    if (s.deployed.includes("api")) {
      try {
        await r.checkMigrations();
      } catch (err) {
        failKind = "migration check";
        throw err;
      }
    }
  } catch (err) {
    log(`attempt ${attemptNo} failed: ${errLine(err)}`);
    for (const app of attempted) r.rollback(app, plan[app]._ref);
    if (attempted.length > 0) {
      try {
        await r.checkHealth();
        log("health check after rollback: ok");
      } catch (e) {
        log(`health check after rollback failed: ${errLine(e)}`);
      }
    }
    return {
      failed: true,
      kind: failKind ?? "build",
      changedMerged,
      merged,
      skipped,
    };
  }
  return { ok: true, merged, skipped };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const r = new Run(opts);
  try {
    r.mainGit([
      "fetch",
      "--no-tags",
      "origin",
      "+refs/heads/main:refs/remotes/origin/main",
    ]);
    r.mainSha = r.mainGit(["rev-parse", "refs/remotes/origin/main"]);

    const prs = await fetchOpenPrs(opts.repo);
    const candidatesAll = prs.filter((p) => p.baseRefName === "main");
    const statuses = await fetchStatuses(
      opts.repo,
      candidatesAll.filter((p) => !p.isCrossRepository),
    );
    const { included, excluded } = selectStaged(prs, statuses, opts.repo);
    r.stagedNow = new Set(
      [...included, ...excluded.map((x) => x.pr)].map((p) => p.number),
    );
    for (const x of excluded)
      r.summary.rejected.push(`#${x.pr.number} (excluded: ${x.reason})`);

    const state0 = await r.readState();
    const changed = changedPrs(included, statuses, state0.stagedPrs);
    const neverLive = neverLivePrs(included, statuses);
    for (const pr of included) {
      if (needsPending(statuses.get(pr.headRefOid))) {
        r.pendingPrs.push(pr);
        await r.setPrStatus(pr, "pending", descriptions.deploying());
      }
    }
    let mainStatus;
    try {
      mainStatus = (
        await rest("GET", `/repos/${opts.repo}/commits/${r.mainSha}/status`)
      ).statuses.find((s) => s.context === "staging");
    } catch {}
    r.mainWasLive = mainStatus?.state === "success";
    if (needsPending(mainStatus))
      await r.setMainStatus("pending", descriptions.deploying());

    const dropped = [];
    let pool = included;
    let result;
    for (let n = 1; n <= 2; n++) {
      // A failed attempt may have applied migrations, so a retry reads the state again.
      const state = n === 1 ? state0 : await r.readState();
      result = await attempt(r, n, pool, changed, state);
      if (!result.failed) break;
      const decision = decideFailure({
        attempt: n,
        changedMerged: result.changedMerged,
        kind: result.kind,
      });
      if (decision.action === "retry") {
        const drop = new Set(decision.drop);
        for (const p of result.merged.filter((p) => drop.has(p.number))) {
          dropped.push({ pr: p, reason: decision.reason });
        }
        r.summary.notes.push(
          `attempt ${n} ${decision.reason}; retried without #${[...drop].join(", #")}`,
        );
        pool = pool.filter((p) => !drop.has(p.number));
        continue;
      }
      for (const d of dropped) await r.setPrStatus(d.pr, "failure", d.reason);
      for (const p of result.merged) {
        if (neverLive.has(p.number))
          await r.setPrStatus(p, "failure", decision.reason);
      }
      await r.setMainStatus("failure", decision.reason);
      for (const x of result.skipped)
        await r.setPrStatus(x.pr, "failure", x.reason);
      r.writeSummary();
      process.exitCode = 1;
      return;
    }
    if (result.dryRun) {
      console.log(JSON.stringify(result, null, 2));
      return;
    }
    for (const d of dropped) await r.setPrStatus(d.pr, "failure", d.reason);
    for (const p of result.merged)
      await r.setPrStatus(p, "success", descriptions.live());
    for (const x of result.skipped)
      await r.setPrStatus(x.pr, "failure", x.reason);
    await r.setMainStatus("success", descriptions.live());
    r.writeSummary();
  } catch (err) {
    console.error(`staging run aborted: ${errLine(err)}`);
    r.summary.notes.push(`aborted: ${errLine(err)}`);
    r.writeSummary();
    for (const pr of r.pendingPrs)
      await r.setPrStatus(pr, "error", "run aborted, see the run log");
    if (r.mainSha)
      await r.setMainStatus("error", "run aborted, see the run log");
    process.exitCode = 1;
  } finally {
    r.cleanup();
  }
}

// Marks this run's still-pending statuses as errored after a cancel or timeout.
async function finalizeCancelled() {
  const { repo } = parseArgs(process.argv.slice(2));
  const url = runUrl();
  const prs = (await fetchOpenPrs(repo)).filter((p) => !p.isCrossRepository);
  const main = await rest("GET", `/repos/${repo}/commits/main`);
  const shas = [...new Set([...prs.map((p) => p.headRefOid), main.sha])];
  const entries = await Promise.all(
    shas.map(async (sha) => ({
      sha,
      status: await fetchStagingStatus(repo, sha).catch(() => undefined),
    })),
  );
  for (const sha of cancelledTargets(entries, url)) {
    await postStatus(
      repo,
      sha,
      "error",
      "run cancelled or timed out, see the run log",
    );
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.includes("--finalize-cancelled")) {
    finalizeCancelled().catch((err) => {
      console.error(`finalize failed: ${errLine(err)}`);
      process.exitCode = 1;
    });
  } else {
    main();
  }
}
