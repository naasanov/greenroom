// Deploy step: the prod-reach guard, the per-app plan, deploys and rollbacks.
import {
  APPS,
  classifyProdProbe,
  currentRelease,
  errLine,
  formatStagedPrs,
  needsDeploy,
} from "../policy.mjs";

const PROD_APPS = ["greenroom-fyi-api", "greenroom-web"];
const flyApp = (app) => `greenroom-staging-${app}`;
const flyConfig = (app) => `infra/fly/staging.${app}.toml`;

// Fails closed: only a clear access denial counts as unreachable; anything else retries then aborts.
export async function guardProd(r) {
  for (const app of PROD_APPS) {
    let verdict;
    for (let i = 0; i < 3; i++) {
      let probe;
      try {
        r.fly.status(app);
        probe = { ok: true };
      } catch (err) {
        probe = {
          ok: false,
          output: `${err.stdout ?? ""}\n${err.stderr ?? ""}`,
        };
      }
      verdict = classifyProdProbe(probe);
      if (verdict.kind !== "unknown") break;
      if (i < 2) await r.sleep(3000);
    }
    if (verdict.kind === "reachable")
      throw new Error(
        `the Fly token can reach production app ${app}; refusing to deploy`,
      );
    if (verdict.kind === "unknown")
      throw new Error(
        `could not confirm the Fly token is denied for ${app}; refusing to deploy`,
      );
    r.log(`prod app ${app} not reachable with this token: ${verdict.line}`);
  }
}

function inputHash(r, app) {
  try {
    const h = r.tree.inputHash(app).trim().split("\n").pop().trim();
    return /^[0-9a-f]+$/.test(h) ? h : null;
  } catch (err) {
    r.log(`input hash for ${app} unavailable: ${errLine(err)}`);
    return null;
  }
}

function liveRelease(r, app) {
  try {
    return currentRelease(JSON.parse(r.fly.releases(flyApp(app))));
  } catch (err) {
    r.log(`could not read releases for ${app}: ${errLine(err)}`);
    return { imageRef: null, hash: null };
  }
}

/** { [app]: { hash, deploy, previousImage } }, read before anything deploys. */
export function planApps(r) {
  const plan = {};
  for (const app of APPS) {
    const hash = inputHash(r, app);
    const cur =
      r.opts.dryRun && !r.env.STAGING_DRY_RELEASES
        ? { imageRef: null, hash: null }
        : liveRelease(r, app);
    plan[app] = {
      hash,
      deploy: needsDeploy(hash, cur.hash),
      previousImage: cur.imageRef,
    };
  }
  return plan;
}

export function deployApp(r, app, hash, buildSha, merged) {
  const args = [
    "deploy",
    ".",
    "--app",
    flyApp(app),
    "--config",
    flyConfig(app),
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
  r.fly.deploy(args);
}

/** Redeploys the previous image. Never throws. */
export function rollback(r, app, imageRef) {
  if (!imageRef) {
    r.log(`warning: no previous image recorded for ${app}; cannot roll back`);
    return;
  }
  try {
    r.fly.deploy([
      "deploy",
      ".",
      "--app",
      flyApp(app),
      "--config",
      flyConfig(app),
      "--image",
      imageRef,
      "--wait-timeout",
      "10m",
    ]);
  } catch (err) {
    r.log(`warning: rollback of ${app} failed: ${errLine(err)}`);
  }
}
