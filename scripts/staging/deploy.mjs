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
import { fetchOpenPrs, fetchStatuses, selectStaged } from "./staged-set.mjs";
import {
  postStatus,
  descriptions,
  conflictReason,
  isStickyFailure,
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

/** A PR needs a fresh "deploying" mark when it has no status or an unfinished one. */
export const isChanged = (status) =>
  !status || (status.state !== "success" && !isStickyFailure(status));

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
      await postStatus(this.o.repo, pr.headRefOid, state, description);
    } catch (err) {
      log(`warning: status for #${pr.number} failed: ${err.message}`);
    }
  }

  async setMainStatus(state, description) {
    if (this.o.dryRun) return;
    try {
      await postStatus(this.o.repo, this.mainSha, state, description);
    } catch (err) {
      log(`warning: main status failed: ${err.message}`);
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
        reason: `skipped: could not fetch head (${err.message})`.slice(0, 140),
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

  // Only PRs that left the staged set own orphans; skipped or excluded PRs are still staged.
  async handleOrphans(orphans, state) {
    const gone = (state.stagedPrs ?? []).filter((n) => !this.stagedNow.has(n));
    for (const o of orphans) {
      if (!o.tag) {
        log(
          `warning: applied migration ${o.hash.slice(0, 12)} has no known tag`,
        );
        this.summary.orphans.push(`${o.hash.slice(0, 12)} (no tag)`);
        continue;
      }
      let owners = [];
      for (const n of gone) {
        try {
          if ((await this.prFiles(n)).includes(`${MIGRATIONS}/${o.tag}.sql`))
            owners.push(n);
        } catch (err) {
          log(`warning: could not read files of #${n}: ${err.message}`);
        }
      }
      if (owners.length === 0) {
        log(`warning: orphan migration ${o.tag} has no attributable PR`);
        this.summary.orphans.push(`${o.tag} (no attributable PR)`);
        continue;
      }
      for (const n of owners) {
        this.summary.orphans.push(`${o.tag} from #${n}`);
        if (this.o.dryRun) continue;
        try {
          await this.flagOrphan(o.tag, n);
        } catch (err) {
          log(
            `warning: flagging orphan ${o.tag} for #${n} failed: ${err.message}`,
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
  guardProd() {
    for (const app of PROD_APPS) {
      let reached = true;
      try {
        run("flyctl", ["status", "--app", app], {
          stdio: ["ignore", "ignore", "ignore"],
        });
      } catch {
        reached = false;
      }
      if (reached)
        throw new Error(
          `the Fly token can reach production app ${app}; refusing to deploy`,
        );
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
      log(
        `input hash for ${app} unavailable: ${String(err.message).split("\n")[0]}`,
      );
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
      log(
        `could not read releases for ${app}: ${String(err.message).split("\n")[0]}`,
      );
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
        ],
        { cwd: this.merged, stdio: "inherit" },
      );
    } catch (err) {
      log(
        `warning: rollback of ${app} failed: ${String(err.message).split("\n")[0]}`,
      );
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

  await r.handleOrphans(norm.orphans, state0);
  const changedMerged = merged
    .filter((p) => changed.has(p.number))
    .map((p) => p.number);

  if (!r.o.dryRun) {
    r.guardProd();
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
    log(`attempt ${attemptNo} failed: ${err.message}`);
    for (const app of attempted) r.rollback(app, plan[app]._ref);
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

    const changed = new Set(
      included
        .filter((p) => isChanged(statuses.get(p.headRefOid)))
        .map((p) => p.number),
    );
    for (const pr of included) {
      const st = statuses.get(pr.headRefOid);
      if (changed.has(pr.number) && st?.state !== "pending") {
        await r.setPrStatus(pr, "pending", descriptions.deploying());
      }
    }
    let mainStatus;
    try {
      mainStatus = (
        await rest("GET", `/repos/${opts.repo}/commits/${r.mainSha}/status`)
      ).statuses.find((s) => s.context === "staging");
    } catch {}
    if (!mainStatus) await r.setMainStatus("pending", descriptions.deploying());

    const state0 = await r.readState();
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
          await r.setPrStatus(p, "failure", decision.reason);
        }
        r.summary.notes.push(
          `attempt ${n} ${decision.reason}; retried without #${[...drop].join(", #")}`,
        );
        pool = pool.filter((p) => !drop.has(p.number));
        continue;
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
    for (const p of result.merged)
      await r.setPrStatus(p, "success", descriptions.live());
    for (const x of result.skipped)
      await r.setPrStatus(x.pr, "failure", x.reason);
    await r.setMainStatus("success", descriptions.live());
    r.writeSummary();
  } catch (err) {
    console.error(`staging run aborted: ${err.message}`);
    r.summary.notes.push(`aborted: ${String(err.message).slice(0, 200)}`);
    r.writeSummary();
    if (r.mainSha)
      await r.setMainStatus("error", "run aborted, see the run log");
    process.exitCode = 1;
  } finally {
    r.cleanup();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main();
}
