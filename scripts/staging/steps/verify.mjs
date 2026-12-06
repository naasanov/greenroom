// Verify step: the staging database's migration state and the health of the deployed apps.
import { readFileSync } from "node:fs";
import { stagedPrNumbers } from "../../../packages/shared/src/staging-wire.js";
import { sha256 } from "../migration-state.mjs";

const API_APP = "greenroom-staging-api";
const API_URL = "https://api.staging.greenroom.fyi";
const WEB_URL = "https://staging.greenroom.fyi";

// Sleeps after every failed try, the last one included.
async function retry(r, fn, { tries, delayMs }) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (err) {
      last = err;
      await r.sleep(delayMs);
    }
  }
  throw last;
}

async function wakeApi(r) {
  for (let i = 0; i < 5; i++) {
    try {
      const res = await r.fly.request(`${API_URL}/health`, {
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) return;
    } catch {}
    await r.sleep(5000);
  }
}

/** { applied, deployed, stagedPrs }, from the live api machine (or --state in a dry run). */
export async function readState(r) {
  if (r.opts.dryRun) return JSON.parse(readFileSync(r.opts.stateFile, "utf8"));
  await wakeApi(r);
  const b64 = r.tree.migrationStateScript().toString("base64");
  const cmd = `sh -c 'echo ${b64} | base64 -d > /tmp/migration-state.mjs && node /tmp/migration-state.mjs'`;
  return retry(
    r,
    async () => {
      const line = r.fly
        .sshConsole(API_APP, cmd)
        .split("\n")
        .reverse()
        .find((l) => l.trim().startsWith("{"));
      if (!line) throw new Error("no JSON in migration state output");
      const { stagedPrsEnv, ...state } = JSON.parse(line);
      return { ...state, stagedPrs: stagedPrNumbers(stagedPrsEnv) };
    },
    { tries: 3, delayMs: 10000 },
  );
}

export async function checkHealth(r) {
  await retry(
    r,
    async () => {
      const res = await r.fly.request(`${API_URL}/health`, {
        signal: AbortSignal.timeout(10000),
      });
      const body = await res.json();
      if (!res.ok || body.status !== "ok") throw new Error("api unhealthy");
    },
    { tries: 10, delayMs: 9000 },
  );
  await retry(
    r,
    async () => {
      const res = await r.fly.request(`${WEB_URL}/`, {
        redirect: "follow",
        signal: AbortSignal.timeout(10000),
      });
      if (res.status !== 200) throw new Error(`web status ${res.status}`);
    },
    { tries: 10, delayMs: 9000 },
  );
}

/** Throws unless every journal entry of the merged tree is applied. */
export async function checkMigrations(r) {
  const state = await readState(r);
  const applied = new Set(state.applied.map((a) => a.hash));
  const missing = r.tree
    .journalTags()
    .filter((tag) => !applied.has(sha256(r.tree.migrationSql(tag))));
  if (missing.length > 0)
    throw new Error(`migrations not applied: ${missing.join(", ")}`);
}
