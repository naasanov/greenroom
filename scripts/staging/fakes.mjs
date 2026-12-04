// In-memory git, tree, fly and github ports for the driver tests.
import { createRun } from "./deploy.mjs";
import { sha256 } from "./migration-state.mjs";

export const REPO = "o/r";
export const MAIN = "mainsha";
export const RUN_URL = "https://gh.invalid/o/r/actions/runs/7";

export const head = (n) => `head${n}`;

export const pr = (number, extra = {}) => ({
  number,
  headRefOid: head(number),
  title: `T${number}`,
  baseRefName: "main",
  isCrossRepository: false,
  headRepository: { nameWithOwner: REPO },
  closingIssues: [
    { number: 100 + number, labels: [{ name: "factory:in-staging" }] },
  ],
  ...extra,
});

export const SQL0 = "create table a();\n";
export const APPLIED0 = { hash: sha256(SQL0), created_at: 100 };

export const state = (extra = {}) => ({
  applied: [APPLIED0],
  deployed: [],
  stagedPrs: [],
  ...extra,
});

// A scripted value: a list is consumed call by call and repeats its last item.
const script = (value) => {
  let i = 0;
  return () =>
    Array.isArray(value) ? value[Math.min(i++, value.length - 1)] : value;
};

/** conflicts: { [pr]: files }; fetchFails: pr numbers; ours: files with an "ours" side. */
export function fakeGit(
  events,
  {
    conflicts = {},
    fetchFails = [],
    onMain = [],
    ours = [],
    changes = {},
  } = {},
) {
  let current;
  const record = (...e) => events.push(["git", ...e]);
  return {
    fetchMain: () => (record("fetchMain"), MAIN),
    resetTree: (sha) => record("resetTree", sha),
    removeTree: () => record("removeTree"),
    fetchHead(p) {
      if (fetchFails.includes(p.number)) throw new Error("no such ref");
    },
    merge(p) {
      current = p.number;
      record("merge", p.number);
      if (conflicts[p.number]) throw new Error("conflict");
    },
    conflicts: () => conflicts[current],
    existsAt: (_rev, file) => onMain.includes(file),
    inOurs: (file) => ours.includes(file),
    keepOurs: (file) => record("keepOurs", file),
    removeFile: (file) => record("removeFile", file),
    commitMerge: () => record("commitMerge"),
    abortMerge: () => record("abortMerge"),
    mainChanges: () => changes.main ?? [],
    prChanges: (_main, sha) => changes[sha] ?? [],
    commitDir: () => (record("commit"), "buildsha"),
  };
}

/** normalize(input, callNo) overrides parts of the journal result. */
export function fakeTree(
  events,
  { normalize = () => ({}), hashes = {}, journal = { "0000_init": SQL0 } } = {},
) {
  const calls = [];
  return {
    calls,
    normalize(input) {
      calls.push(input);
      return {
        rejections: [],
        orphans: [],
        bumps: [],
        ...normalize(input, calls.length),
      };
    },
    installTomls: (apps) => events.push(["tree", "installTomls", ...apps]),
    inputHash(app) {
      const hash = app in hashes ? hashes[app] : "abc123";
      if (hash instanceof Error) throw hash;
      return `noise\n${hash}\n`;
    },
    journalTags: () => Object.keys(journal),
    migrationSql: (tag) => journal[tag],
    migrationStateScript: () => Buffer.from("state script"),
    dispose: () => events.push(["tree", "dispose"]),
  };
}

const denied = "Error: unauthorized";

/**
 * states: one per migration state read (an Error fails every try of that read).
 * deploys / rollbacks: { [app]: "ok" | "fail" | list }. prod: { [app]: "denied" | "reachable" | "unknown" }.
 */
export function fakeFly(
  events,
  {
    states = [state()],
    releases = {},
    deploys = {},
    rollbacks = {},
    prod = {},
    apiHealth = "ok",
    webStatus = 200,
  } = {},
) {
  const nextState = script(states);
  let pending;
  let failures = 0;
  const outcomes = {};
  const outcome = (kind, table, app) => {
    outcomes[`${kind}:${app}`] ??= script(table[app] ?? "ok");
    return outcomes[`${kind}:${app}`]();
  };
  const probes = {};
  const api = script(apiHealth);
  const web = script(webStatus);
  const json = (body, status = 200) => ({
    ok: status < 300,
    status,
    json: async () => body,
  });
  return {
    sshConsole(app, command) {
      events.push(["fly", "ssh", app, command]);
      // One state is consumed per read: a failing read takes all three tries.
      pending ??= nextState();
      const value = pending;
      if (value instanceof Error) {
        if (++failures === 3) {
          pending = undefined;
          failures = 0;
        }
        throw value;
      }
      pending = undefined;
      const { stagedPrs, ...rest } = value;
      const stagedPrsEnv = stagedPrs
        .map((n) => `${n}:${"a".repeat(40)}`)
        .join();
      return `Connecting...\n${JSON.stringify({ ...rest, stagedPrsEnv })}\n`;
    },
    status(app) {
      events.push(["fly", "status", app]);
      probes[app] ??= script(prod[app] ?? "denied");
      const verdict = probes[app]();
      if (verdict === "reachable") return;
      throw Object.assign(new Error("Command failed: flyctl status"), {
        stderr: verdict === "denied" ? denied : "connection reset",
      });
    },
    releases(app) {
      events.push(["fly", "releases", app]);
      const ref = releases[app.replace("greenroom-staging-", "")];
      if (ref instanceof Error) throw ref;
      return JSON.stringify([
        { Version: 1, Status: "complete", ImageRef: ref ?? `r/${app}:h-0ld` },
      ]);
    },
    deploy(args) {
      const app = args[args.indexOf("--app") + 1].replace(
        "greenroom-staging-",
        "",
      );
      const isRollback = args.includes("--image");
      const kind = isRollback ? "rollback" : "deploy";
      events.push(["fly", kind, app, args]);
      if (outcome(kind, isRollback ? rollbacks : deploys, app) === "fail")
        throw new Error("Command failed: flyctl deploy");
    },
    async request(url) {
      const isApi = url.includes("api.");
      events.push(["fly", "request", isApi ? "api" : "web"]);
      if (isApi) {
        const v = api();
        return v === "ok" ? json({ status: "ok" }) : json({ status: v }, 503);
      }
      return json({}, web());
    },
  };
}

/** statuses: { [sha]: status } at run start. Posts overwrite them, as GitHub does. */
export function fakeGithub(
  events,
  {
    prs = [],
    statuses = {},
    moved = [],
    files = {},
    issues = {},
    comments = {},
    statusReadFails = [],
    postFails = [],
    mainHead = MAIN,
  } = {},
) {
  const current = new Map(Object.entries(statuses));
  const posts = [];
  const read = (sha) => {
    if (statusReadFails.includes(sha)) throw new Error("GitHub 500");
    return current.get(sha);
  };
  return {
    posts,
    current,
    openPrs: async () => prs,
    statuses: async (list) =>
      new Map(list.map((p) => [p.headRefOid, current.get(p.headRefOid)])),
    stagingStatus: async (sha) => read(sha),
    async postStatus(sha, status, description) {
      if (postFails.includes(sha)) throw new Error("GitHub 502");
      posts.push([sha, status, description]);
      current.set(sha, { state: status, description, target_url: RUN_URL });
    },
    mainHead: async () => mainHead,
    prHead: async (n) => (moved.includes(n) ? "moved" : head(n)),
    async prFiles(n) {
      if (files[n] instanceof Error) throw files[n];
      return files[n] ?? [];
    },
    async closingIssues(n) {
      if (issues[n] instanceof Error) throw issues[n];
      return issues[n] ?? [100 + n];
    },
    addLabel: async (issue, label) =>
      events.push(["github", "label", issue, label]),
    comments: async (issue) =>
      (comments[issue] ?? []).map((body) => ({ body })),
    comment: async (issue, body) =>
      events.push(["github", "comment", issue, body]),
  };
}

/** A run wired to fakes. `x` exposes what happened. */
export function harness({ opts = {}, env = {}, git, tree, fly, github } = {}) {
  const events = [];
  const logs = [];
  const sleeps = [];
  const x = {
    events,
    logs,
    sleeps,
    failed: 0,
    tree: fakeTree(events, tree),
    github: fakeGithub(events, github),
    /** Events of one port and kind, without those two fields. */
    of: (port, kind) =>
      events
        .filter((e) => e[0] === port && e[1] === kind)
        .map((e) => e.slice(2)),
  };
  x.run = createRun(
    { dryRun: false, repo: REPO, ...opts },
    {
      git: fakeGit(events, git),
      tree: x.tree,
      fly: fakeFly(events, fly),
      github: x.github,
      sleep: async (ms) => sleeps.push(ms),
      env,
      log: (...a) => logs.push(a.join(" ")),
      error: (...a) => logs.push(a.join(" ")),
      fail: () => x.failed++,
    },
  );
  return x;
}
