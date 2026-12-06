#!/usr/bin/env node
// Builds staging as main plus every staged PR and deploys it to Fly. See .github/workflows/staging.yml.
// Usage: node scripts/staging/deploy.mjs [--dry-run --state <file>] [--main-dir <dir>] [--repo <owner/name>]
// Holds the run policy; steps/ does the work through the ports in ports/.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  APPS,
  cancelledTargets,
  changedPrs,
  decideFailure,
  errLine,
  neverLivePrs,
} from "./policy.mjs";
import { createFly } from "./ports/fly.mjs";
import { createGit } from "./ports/git.mjs";
import { createGithub } from "./ports/github.mjs";
import { createTree } from "./ports/tree.mjs";
import { runUrl } from "./status.mjs";
import { deployApp, guardProd, planApps, rollback } from "./steps/deploy.mjs";
import { commitNormalized, mergeAndNormalize } from "./steps/normalize.mjs";
import {
  handleOrphans,
  markDeploying,
  readMainStatus,
  reportAbort,
  reportFailure,
  reportSuccess,
} from "./steps/report.mjs";
import { selectStagedSet } from "./steps/select.mjs";
import { checkHealth, checkMigrations, readState } from "./steps/verify.mjs";

export * from "./policy.mjs";

/** The state of one run, plus the ports and process effects it works through. */
export function createRun(
  opts,
  {
    git,
    tree,
    fly,
    github,
    sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
    env = process.env,
    log = (...a) => console.log(...a),
    error = (...a) => console.error(...a),
    fail = () => {
      process.exitCode = 1;
    },
  },
) {
  return {
    opts,
    git,
    tree,
    fly,
    github,
    sleep,
    env,
    log,
    error,
    fail,
    summary: {
      merged: [],
      skipped: [],
      rejected: [],
      bumps: [],
      deployed: [],
      notDeployed: [],
      orphans: [],
      notes: [],
    },
    pendingPrs: [],
    everMerged: new Set(),
    appliedTags: new Map(),
    stagedNow: undefined,
    mainSha: undefined,
    mainStatus: undefined,
    mainKnown: false,
    mainWasLive: false,
    stickyShas: new Set(),
    buildSha: undefined,
  };
}

/**
 * One build and deploy of the candidates. A failed deploy or check rolls back and returns
 * { failed }; anything that fails before the first deploy throws and aborts the run.
 */
export async function attempt(r, attemptNo, candidates, changed, state) {
  const s = r.summary;
  s.merged = [];
  s.skipped = [];
  s.bumps = [];
  s.deployed = [];
  s.notDeployed = [];
  s.orphans = [];

  const { merged, skipped, norm } = await mergeAndNormalize(
    r,
    candidates,
    state,
  );
  const buildSha = commitNormalized(r);
  r.buildSha = buildSha;
  s.merged = merged.map((p) => `#${p.number} ${p.title}`);
  s.skipped = skipped.map((x) => `#${x.pr.number}: ${x.reason}`);
  s.bumps = norm.bumps.map((b) => `${b.tag}: ${b.from} -> ${b.to}`);

  await handleOrphans(r, norm.orphans, state, merged);
  for (const p of merged) r.everMerged.add(p.number);
  const changedMerged = merged
    .filter((p) => changed.has(p.number))
    .map((p) => p.number);

  if (!r.opts.dryRun) {
    await guardProd(r);
  }
  r.tree.installTomls(APPS);

  const plan = planApps(r);
  if (r.opts.dryRun) {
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
        deployApp(r, app, plan[app].hash, buildSha, merged);
      } catch {
        failKind = "build";
        throw new Error(`deploy of ${app} failed`);
      }
      s.deployed.push(app);
    }
    try {
      await checkHealth(r);
    } catch {
      failKind = "health check";
      throw new Error("health check failed");
    }
    if (s.deployed.includes("api")) {
      try {
        await checkMigrations(r);
      } catch (err) {
        failKind = "migration check";
        throw err;
      }
    }
  } catch (err) {
    r.log(`attempt ${attemptNo} failed: ${errLine(err)}`);
    for (const app of attempted) rollback(r, app, plan[app].previousImage);
    if (attempted.length > 0) {
      try {
        await checkHealth(r);
        r.log("health check after rollback: ok");
      } catch (e) {
        r.log(`health check after rollback failed: ${errLine(e)}`);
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

/** The whole run: select, up to two attempts, and a final status for every marked head. */
export async function main(r) {
  try {
    r.mainSha = r.git.fetchMain();
    await readMainStatus(r);
    const { included, statuses } = await selectStagedSet(r);
    const state0 = await readState(r);
    const changed = changedPrs(included, statuses, state0.stagedPrs);
    const neverLive = neverLivePrs(included, statuses);
    await markDeploying(r, included, statuses);

    const dropped = [];
    let pool = included;
    let result;
    for (let n = 1; n <= 2; n++) {
      // A failed attempt may have applied migrations, so a retry reads the state again.
      const state = n === 1 ? state0 : await readState(r);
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
      await reportFailure(r, dropped, result, neverLive, decision.reason);
      r.fail();
      return;
    }
    if (result.dryRun) {
      r.log(JSON.stringify(result, null, 2));
      return;
    }
    await reportSuccess(r, dropped, result);
  } catch (err) {
    await reportAbort(r, err);
    r.fail();
  } finally {
    r.git.removeTree();
    r.tree.dispose();
  }
}

/** Marks this run's still-pending statuses as errored after a cancel or timeout. */
export async function finalizeCancelled({ github, env = process.env }) {
  const url = runUrl(env);
  const prs = (await github.openPrs()).filter((p) => !p.isCrossRepository);
  const mainSha = await github.mainHead();
  const shas = [...new Set([...prs.map((p) => p.headRefOid), mainSha])];
  const entries = await Promise.all(
    shas.map(async (sha) => ({
      sha,
      status: await github.stagingStatus(sha).catch(() => undefined),
    })),
  );
  for (const sha of cancelledTargets(entries, url)) {
    await github.postStatus(
      sha,
      "error",
      "run cancelled or timed out, see the run log",
    );
  }
}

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

function createPorts({ mainDir, repo }) {
  const tmpDir = mkdtempSync(
    join(process.env.RUNNER_TEMP ?? tmpdir(), "staging-"),
  );
  const mergedDir = join(tmpDir, "merged");
  return {
    git: createGit({ mainDir, mergedDir }),
    tree: createTree({ mainDir, mergedDir, tmpDir }),
    fly: createFly({ cwd: mergedDir }),
    github: createGithub(repo),
  };
}

async function cli(argv) {
  const opts = parseArgs(argv);
  await main(createRun(opts, createPorts(opts)));
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  if (process.argv.includes("--finalize-cancelled")) {
    const finalize = async () => {
      const { repo } = parseArgs(process.argv.slice(2));
      await finalizeCancelled({ github: createGithub(repo) });
    };
    finalize().catch((err) => {
      console.error(`finalize failed: ${errLine(err)}`);
      process.exitCode = 1;
    });
  } else {
    cli(process.argv.slice(2));
  }
}
