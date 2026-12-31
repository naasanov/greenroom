// `pnpm test:e2e:ci -- <filters> [--project=desktop|mobile|both] [-g pattern] [--staging]`
// Runs specs for the pushed HEAD in e2e-targeted.yml and waits. Env (seconds): E2E_CI_APPEAR,
// E2E_CI_LIMIT, E2E_CI_POLL. Exit: 0 passed, 1 failed, 2 gh, 3 no run, 4 timeout, 5 refused.
import { execFileSync } from "node:child_process";
import console from "node:console";
import { randomUUID } from "node:crypto";
import process from "node:process";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { pathToFileURL } from "node:url";

export const EXIT = {
  passed: 0,
  failed: 1,
  gh: 2,
  noRun: 3,
  timeout: 4,
  refused: 5,
};
const WORKFLOW = "e2e-targeted.yml";
const PROJECTS = ["desktop", "mobile", "both"];
export const USAGE =
  "pnpm test:e2e:ci -- <filters> [--project=desktop|mobile|both] [-g pattern] [--staging]";

/** Returns the request, { help: true }, or { error }. */
export function parseArgs(argv) {
  const request = {
    specs: [],
    project: "desktop",
    grep: "",
    staging: false,
  };
  const args = argv.filter((a) => a !== "--");
  for (let i = 0; i < args.length; i++) {
    const [, flag, inline] = /^(--[^=]+)=(.*)$/s.exec(args[i]) ?? [];
    const name = flag ?? args[i];
    const value = () => inline ?? args[++i] ?? "";
    if (name === "-h" || name === "--help") return { help: true };
    else if (name === "--staging") request.staging = true;
    else if (name === "--project") request.project = value();
    else if (name === "-g" || name === "--grep") request.grep = value();
    else if (name.startsWith("-")) return { error: `unknown flag ${name}` };
    else if (/\s/.test(name))
      return { error: `spec filter contains whitespace: ${name}` };
    else request.specs.push(name);
  }
  if (!PROJECTS.includes(request.project))
    return { error: `--project must be one of ${PROJECTS.join(", ")}` };
  if (request.specs.length === 0 && !request.grep)
    return { error: "give a spec filter or -g pattern" };
  return request;
}

/** Why the local state cannot be tested remotely, or null. */
export function preflight({ dirty, branch, head, remoteHead }) {
  if (dirty) return `tracked files have uncommitted changes:\n${dirty}`;
  if (!branch) return "HEAD is detached; check out a branch";
  if (!remoteHead) return `branch ${branch} is not on origin; push it first`;
  if (remoteHead !== head)
    return `origin/${branch} is at ${remoteHead.slice(0, 7)} but HEAD is ${head.slice(0, 7)}; push (or pull) first`;
  return null;
}

/** The run whose name carries the request id. */
export function matchRun(runs, id) {
  return runs.find((run) => run.displayTitle.split(" ").includes(id));
}

/** Failing tests and totals from `gh run view --log-failed`, else the lines up to the error. */
export function excerpt(log, max = 60) {
  const lines = stripVTControlCharacters(log)
    .split("\n")
    .map((line) =>
      line.replace(
        /^(?:[^\t]*\t[^\t]*\t)?\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z /,
        "",
      ),
    );
  const picked = [];
  const seen = new Set();
  for (let i = 0; i < lines.length; i++) {
    const header = /^\s*\d+\) (\[(?:desktop|mobile)\] › .*?)[\s─]*$/.exec(
      lines[i],
    );
    if (header && !seen.has(header[1])) {
      seen.add(header[1]);
      const detail = lines.slice(i + 1, i + 12).filter((l) => l.trim());
      picked.push(header[1], ...detail.slice(0, 5));
    } else if (/^\s*\d+ (failed|flaky|passed|skipped)\b/.test(lines[i])) {
      picked.push(lines[i]);
    }
  }
  if (seen.size) return picked.slice(0, max).join("\n");
  // Setup, build and "no tests" failures explain themselves just above the step's exit line.
  const at = lines.findIndex((l) => l.startsWith("##[error]Process completed"));
  return lines
    .slice(0, at < 0 ? lines.length : at + 1)
    .filter((l) => l.trim())
    .slice(-30)
    .join("\n");
}

const exec = (cmd, args) =>
  execFileSync(cmd, args, {
    encoding: "utf8",
    timeout: 60_000,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  }).trimEnd();
const git = (...args) => exec("git", args);
const gh = (...args) => exec("gh", args);
const errorText = (error) => String(error.stderr || error.message).trim();

const stop = (code, message) => {
  console.error(`e2e-ci: ${message}`);
  process.exit(code);
};

function localState() {
  let branch = "";
  try {
    branch = git("symbolic-ref", "--quiet", "--short", "HEAD");
  } catch {
    // Detached HEAD exits non-zero.
  }
  return {
    dirty: git("status", "--porcelain", "--untracked-files=no"),
    branch,
    head: git("rev-parse", "HEAD"),
    remoteHead: branch
      ? git("ls-remote", "origin", `refs/heads/${branch}`).split("\t")[0]
      : "",
  };
}

// Retries gh until it returns a truthy result or the deadline passes.
async function poll(read, deadline, interval) {
  let lastError;
  for (;;) {
    try {
      const result = read();
      lastError = undefined;
      if (result) return { result };
    } catch (error) {
      lastError = errorText(error);
    }
    if (Date.now() >= deadline) return { lastError };
    await sleep(interval);
  }
}

async function main() {
  const request = parseArgs(process.argv.slice(2));
  if (request.help) return console.log(USAGE);
  if (request.error) stop(EXIT.refused, `${request.error}\nusage: ${USAGE}`);
  let state;
  try {
    state = localState();
  } catch (error) {
    stop(EXIT.refused, `git failed: ${errorText(error)}`);
  }
  const problem = preflight(state);
  if (problem) stop(EXIT.refused, problem);

  const seconds = (name, fallback) =>
    Number(process.env[name] || fallback) * 1000;
  const appear = seconds("E2E_CI_APPEAR", 180);
  const limit = seconds("E2E_CI_LIMIT", 1500);
  const interval = seconds("E2E_CI_POLL", 10);
  const id = randomUUID();
  const start = Date.now();
  const fields = {
    "request-id": id,
    project: request.project,
    specs: request.specs.join(" "),
    grep: request.grep,
    staging: String(request.staging),
  };
  try {
    gh(
      "workflow",
      "run",
      WORKFLOW,
      "--ref",
      state.branch,
      ...Object.entries(fields).flatMap(([k, v]) => ["-f", `${k}=${v}`]),
    );
  } catch (error) {
    stop(EXIT.gh, `dispatch failed: ${errorText(error)}`);
  }

  const found = await poll(
    () =>
      matchRun(
        JSON.parse(
          gh(
            "run",
            "list",
            "--workflow",
            WORKFLOW,
            "--branch",
            state.branch,
            "--event",
            "workflow_dispatch",
            "--limit",
            "50",
            "--json",
            "databaseId,displayTitle,headSha,url",
          ),
        ),
        id,
      ),
    start + Math.min(appear, limit),
    Math.min(interval, 5000),
  );
  if (!found.result) {
    if (found.lastError) stop(EXIT.gh, `gh kept failing: ${found.lastError}`);
    stop(EXIT.noRun, `no run named ${id} appeared`);
  }
  const run = found.result;
  console.log(`e2e-ci: ${run.url}`);
  if (run.headSha !== state.head)
    stop(
      EXIT.noRun,
      `the run is for ${run.headSha.slice(0, 7)}, not HEAD ${state.head.slice(0, 7)}; the branch moved`,
    );

  const runId = String(run.databaseId);
  const done = await poll(
    () => {
      const view = JSON.parse(
        gh("run", "view", runId, "--json", "status,conclusion"),
      );
      return view.status === "completed" && view;
    },
    start + limit,
    interval,
  );
  if (!done.result) {
    if (done.lastError) stop(EXIT.gh, `gh kept failing: ${done.lastError}`);
    stop(EXIT.timeout, `not finished after ${limit / 1000}s: ${run.url}`);
  }
  const { conclusion } = done.result;
  const took = Math.round((Date.now() - start) / 1000);
  console.log(`e2e-ci: ${conclusion} after ${took}s`);
  if (conclusion === "success") return;
  if (conclusion === "timed_out") stop(EXIT.timeout, "the job timed out");
  try {
    console.log(excerpt(gh("run", "view", runId, "--log-failed")));
  } catch (error) {
    console.error(`e2e-ci: could not read the log: ${errorText(error)}`);
  }
  console.log(`e2e-ci: report: gh run download ${runId} -D /tmp/e2e-${runId}`);
  process.exit(EXIT.failed);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
