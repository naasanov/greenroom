// One test per branch of main() and finalizeCancelled().
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { finalizeCancelled, main } from "./deploy.mjs";
import {
  APPLIED0,
  fakeGithub,
  harness,
  head,
  MAIN,
  pr,
  RUN_URL,
  state,
} from "./fakes.mjs";
import { sha256 } from "./migration-state.mjs";

const M = "packages/db/migrations";
const LIVE = { state: "success", description: "live on staging" };
const ABORTED = "run aborted, see the run log";

const github = (prs, statuses = {}, extra = {}) => ({
  prs: prs.map((n) => (typeof n === "number" ? pr(n) : n)),
  statuses,
  ...extra,
});

async function run(setup) {
  const x = harness(setup);
  await main(x.run);
  const posts = x.github.posts;
  x.statusesOf = (sha) =>
    posts.filter((p) => p[0] === sha).map((p) => p.slice(1));
  x.last = (n) => x.statusesOf(n === "main" ? MAIN : head(n)).at(-1);
  // No head this run marked pending is left that way.
  for (const [sha, status] of x.github.current) {
    if (posts.some((p) => p[0] === sha && p[1] === "pending"))
      assert.notEqual(status.state, "pending", `${sha} left pending`);
  }
  assert.deepEqual(x.events.slice(-2), [
    ["git", "removeTree"],
    ["tree", "dispose"],
  ]);
  return x;
}

test("success: pending first, then live for merged heads and main", async () => {
  const x = await run({ github: github([1, 2], { [head(2)]: LIVE }) });
  assert.deepEqual(x.github.posts, [
    [head(1), "pending", "deploying"],
    [MAIN, "pending", "deploying"],
    [head(1), "success", "live on staging"],
    [head(2), "success", "live on staging"],
    [MAIN, "success", "live on staging"],
  ]);
  assert.equal(x.failed, 0);
});

test("the migration state script is shipped over fly ssh", async () => {
  const x = await run({ github: github([1]) });
  const [app, command] = x.of("fly", "ssh")[0];
  assert.equal(app, "greenroom-staging-api");
  const b64 = Buffer.from("state script").toString("base64");
  assert.equal(
    command,
    `sh -c 'echo ${b64} | base64 -d > /tmp/migration-state.mjs && node /tmp/migration-state.mjs'`,
  );
});

test("skipped PRs fail and the rest go live", async () => {
  const x = await run({
    github: github([1, 2]),
    git: { conflicts: { 2: ["a.txt"] }, changes: { [head(1)]: ["a.txt"] } },
  });
  assert.deepEqual(x.last(1), ["success", "live on staging"]);
  assert.deepEqual(x.last(2), [
    "failure",
    "skipped: conflicts with #1 in a.txt",
  ]);
  assert.equal(x.failed, 0);
});

test("excluded PRs stay untouched and count as still staged", async () => {
  const sticky = { state: "failure", description: "failed: build" };
  const x = await run({
    github: github([1, 2], { [head(2)]: sticky }),
  });
  assert.deepEqual(x.statusesOf(head(2)), []);
  assert.deepEqual([...x.run.stagedNow], [1, 2]);
  assert.deepEqual(x.run.summary.rejected, ["#2 (excluded: failed: build)"]);
});

test("a head with an earlier non-sticky status is not marked pending", async () => {
  const skipped = { state: "failure", description: "skipped: x" };
  const x = await run({
    github: github([1], { [head(1)]: skipped, [MAIN]: LIVE }),
  });
  assert.deepEqual(x.github.posts, [
    [head(1), "success", "live on staging"],
    [MAIN, "success", "live on staging"],
  ]);
});

test("retry: drops the new PR, which fails with attempt 1's reason", async () => {
  const x = await run({
    github: github([1, 2], { [head(1)]: LIVE }),
    fly: {
      states: [state({ stagedPrs: [1] })],
      deploys: { api: ["fail", "ok"] },
    },
  });
  assert.deepEqual(x.last(1), ["success", "live on staging"]);
  assert.deepEqual(x.statusesOf(head(2)), [
    ["pending", "deploying"],
    ["failure", "failed: build"],
  ]);
  assert.deepEqual(x.last("main"), ["success", "live on staging"]);
  assert.deepEqual(x.run.summary.notes, [
    "attempt 1 failed: build; retried without #2",
  ]);
  assert.deepEqual(
    x.tree.calls.map((c) => c.prs.map((p) => p.number)),
    [[1, 2], [1]],
  );
  assert.equal(x.failed, 0);
});

test("retry reads the migration state again and builds from it", async () => {
  const first = state();
  const second = state({
    applied: [APPLIED0, { hash: "applied-by-attempt-1", created_at: 900 }],
  });
  const x = await run({
    github: github([1]),
    fly: { states: [first, second], deploys: { web: ["fail", "ok"] } },
  });
  assert.deepEqual(
    x.tree.calls.map((c) => c.state.applied.length),
    [1, 2],
  );
  const order = x.events
    .filter((e) => e[1] === "ssh" || e[1] === "resetTree")
    .map((e) => e[1]);
  // read, build 1, read again, build 2, then the post-deploy migration check.
  assert.deepEqual(order, ["ssh", "resetTree", "ssh", "resetTree", "ssh"]);
});

test("a PR dropped by the retry keeps a note about its applied migration", async () => {
  const sql = "-- one\n";
  const x = await run({
    github: github([1], {}, { files: { 1: [`${M}/0001_one.sql`] } }),
    fly: {
      states: [
        state(),
        state({ applied: [APPLIED0, { hash: sha256(sql), created_at: 200 }] }),
      ],
      deploys: { web: ["fail", "ok"] },
    },
    tree: {
      normalize: (_input, call) =>
        call === 2 ? { orphans: [{ hash: sha256(sql), tag: "0001_one" }] } : {},
    },
  });
  assert.deepEqual(x.last(1), [
    "failure",
    "failed: build (migration 0001_one stays applied)",
  ]);
  assert.deepEqual(
    x.events.filter((e) => e[0] === "github"),
    [],
  );
});

test("terminal failure after a retry settles every head and exits non-zero", async () => {
  const x = await run({
    github: github([1, 2, 3, 4], {
      [head(2)]: LIVE,
      [head(3)]: { state: "pending" },
    }),
    fly: { states: [state({ stagedPrs: [] })], webStatus: 500 },
    git: { conflicts: { 3: ["a.txt"] } },
  });
  // Dropped by attempt 1: heads 1 and 4 are new, head 2 was live but new to the set.
  for (const n of [1, 2, 4])
    assert.deepEqual(x.last(n), ["failure", "failed: health check"]);
  assert.deepEqual(x.last(3), [
    "failure",
    "skipped: conflicts with an earlier change in a.txt",
  ]);
  assert.deepEqual(x.last("main"), ["failure", "failed: health check"]);
  assert.deepEqual(x.run.summary.notes, [
    "attempt 1 failed: health check; retried without #1, #2, #4",
  ]);
  assert.equal(x.of("git", "resetTree").length, 2);
  assert.equal(x.failed, 1);
});

// A PR skipped by attempt 1 is the one way a head reaches the last attempt unfinished.
test("terminal failure fails never-live merged heads; live ones keep success", async () => {
  const x = harness({
    github: github([1, 2, 3], { [head(3)]: LIVE }),
    fly: { states: [state({ stagedPrs: [3] })], webStatus: 500 },
  });
  // Head 2 conflicts only while head 1 is in the build.
  let builds = 0;
  const { resetTree, merge } = x.run.git;
  x.run.git.resetTree = (sha) => (builds++, resetTree(sha));
  x.run.git.merge = (p) => {
    if (builds === 1 && p.number === 2) throw new Error("conflict");
    merge(p);
  };
  x.run.git.conflicts = () => ["a.txt"];
  await main(x.run);
  const last = (sha) => x.github.posts.filter((p) => p[0] === sha).at(-1);
  assert.deepEqual(last(head(2)), [head(2), "failure", "failed: health check"]);
  assert.equal(last(head(3)), undefined);
  assert.equal(x.failed, 1);
});

test("nothing new in the set: terminal failure without a retry", async () => {
  const x = await run({
    github: github([1], { [head(1)]: LIVE }),
    fly: { states: [state({ stagedPrs: [1] })], webStatus: 500 },
  });
  assert.equal(x.of("git", "resetTree").length, 1);
  assert.equal(x.of("fly", "ssh").length, 1);
  assert.deepEqual(x.statusesOf(head(1)), []);
  assert.deepEqual(x.last("main"), ["failure", "failed: health check"]);
  assert.equal(x.failed, 1);
});

test("a live main keeps its success on a failed re-run", async () => {
  const x = await run({
    github: github([1], { [head(1)]: LIVE, [MAIN]: LIVE }),
    fly: { states: [state({ stagedPrs: [1] })], webStatus: 500 },
  });
  assert.deepEqual(x.statusesOf(MAIN), []);
  assert.ok(
    x.logs.includes(
      "main stays live; not posting failure: failed: health check",
    ),
  );
  assert.equal(x.failed, 1);
});

test("abort errors every head this run marked pending, and main", async () => {
  const x = await run({
    github: github([1, 2], { [head(2)]: LIVE }),
    fly: { prod: { "greenroom-web": "reachable" } },
  });
  assert.deepEqual(x.last(1), ["error", ABORTED]);
  assert.deepEqual(x.statusesOf(head(2)), []);
  assert.deepEqual(x.last("main"), ["error", ABORTED]);
  assert.match(x.run.summary.notes[0], /^aborted: the Fly token can reach/);
  assert.equal(x.failed, 1);
});

test("abort leaves a live main alone", async () => {
  const x = await run({
    github: github([1], { [MAIN]: LIVE }),
    fly: { prod: { "greenroom-web": "reachable" } },
  });
  assert.deepEqual(x.statusesOf(MAIN), []);
});

test("abort keeps a rejection sticky and errors the other pending heads", async () => {
  const x = await run({
    github: github([1, 2]),
    fly: { prod: { "greenroom-web": "reachable" } },
    tree: {
      normalize: (_i, call) =>
        call === 1 ? { rejections: [{ number: 2, reason: "bad" }] } : {},
    },
  });
  assert.deepEqual(x.statusesOf(head(2)), [
    ["pending", "deploying"],
    ["failure", "failed: bad"],
  ]);
  assert.deepEqual(x.last(1), ["error", ABORTED]);
});

test("abort on the retry's state read settles dropped and pending heads", async () => {
  const x = await run({
    github: github([1]),
    fly: {
      states: [state(), new Error("ssh down")],
      deploys: { api: "fail" },
    },
  });
  assert.deepEqual(x.last(1), ["error", ABORTED]);
  assert.deepEqual(x.last("main"), ["error", ABORTED]);
  assert.equal(x.of("git", "resetTree").length, 1);
  assert.equal(x.failed, 1);
});

test("abort at the first state read leaves a live main alone", async () => {
  const x = await run({
    github: github([1], { [MAIN]: LIVE }),
    fly: { states: [new Error("ssh down")] },
  });
  assert.deepEqual(x.statusesOf(MAIN), []);
  assert.deepEqual(x.sleeps, [10000, 10000, 10000]);
  assert.equal(x.failed, 1);
});

test("abort at the first state read errors a main that is not live", async () => {
  const x = await run({
    github: github([1]),
    fly: { states: [new Error("ssh down")] },
  });
  assert.deepEqual(x.github.posts, [[MAIN, "error", ABORTED]]);
});

// An unreadable main status is unknown: only a success may overwrite it.
test("an unreadable main status is never overwritten by pending, error or failure", async () => {
  const unreadable = { statusReadFails: [MAIN] };
  const cases = {
    abort: { prod: { "greenroom-web": "reachable" } },
    failure: { webStatus: 500, states: [state({ stagedPrs: [1] })] },
  };
  for (const [name, fly] of Object.entries(cases)) {
    const x = await run({
      github: github([1], { [MAIN]: LIVE, [head(1)]: LIVE }, unreadable),
      fly,
    });
    assert.deepEqual(x.statusesOf(MAIN), [], name);
  }
  const x = await run({ github: github([1], { [MAIN]: LIVE }, unreadable) });
  assert.deepEqual(x.statusesOf(MAIN), [["success", "live on staging"]]);
});

test("an abort before main is known posts nothing", async () => {
  const x = harness({ github: github([1]) });
  x.run.git.fetchMain = () => {
    throw new Error("offline");
  };
  await main(x.run);
  assert.deepEqual(x.github.posts, []);
  assert.equal(x.failed, 1);
});

test("the api is woken at most five times before reading state", async () => {
  const x = await run({
    github: github([]),
    fly: {
      apiHealth: [...Array(5).fill("asleep"), "ok"],
    },
  });
  assert.deepEqual(x.sleeps.slice(0, 5), Array(5).fill(5000));
  assert.equal(x.failed, 0);
});

test("a state read without JSON is retried and then aborts", async () => {
  const x = harness({ github: github([1]) });
  x.run.fly.sshConsole = () => "Connecting...\n";
  await main(x.run);
  assert.ok(
    x.logs.includes("staging run aborted: no JSON in migration state output"),
  );
});

// The head moves after the pending mark; the old SHA still gets its terminal status.
test("a marked head that moves gets a terminal status on its old SHA", async () => {
  const cases = {
    success: [{}, "success", "live on staging"],
    failure: [
      { webStatus: 500, states: [state({ stagedPrs: [] })] },
      "failure",
      "failed: health check",
    ],
    abort: [{ prod: { "greenroom-web": "reachable" } }, "error", ABORTED],
  };
  for (const [name, [fly, status, text]] of Object.entries(cases)) {
    const x = harness({ github: github([1]), fly });
    const seen = new Set();
    x.run.github.prHead = async (n) =>
      seen.has(n) || !seen.add(n) ? "moved" : head(n);
    await main(x.run);
    assert.deepEqual(
      x.github.posts.filter((p) => p[0] === head(1)).at(-1),
      [head(1), status, text],
      name,
    );
    assert.notEqual(x.github.current.get(head(1)).state, "pending", name);
  }
});

test("a moved head gets no status", async () => {
  const x = await run({ github: github([1], {}, { moved: [1] }) });
  assert.deepEqual(x.statusesOf(head(1)), []);
  assert.ok(x.logs.includes("#1 head moved; not posting status"));
});

test("a failed status post is logged and the run goes on", async () => {
  const x = await run({
    github: github([1, 2], {}, { postFails: [head(1), MAIN] }),
  });
  assert.deepEqual(x.last(2), ["success", "live on staging"]);
  assert.ok(x.logs.includes("warning: status for #1 failed: GitHub 502"));
  assert.ok(x.logs.includes("warning: main status failed: GitHub 502"));
  assert.equal(x.failed, 0);
});

test("a dry run prints the plan and posts nothing", async () => {
  const dir = mkdtempSync(join(tmpdir(), "dry-"));
  try {
    const stateFile = join(dir, "state.json");
    writeFileSync(stateFile, JSON.stringify(state({ stagedPrs: [1] })));
    const x = await run({
      opts: { dryRun: true, stateFile },
      github: github([1]),
    });
    assert.deepEqual(x.github.posts, []);
    assert.equal(JSON.parse(x.logs.at(-1)).dryRun, true);
    assert.deepEqual(
      x.events.filter((e) => e[0] === "fly"),
      [],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("success, failure and abort all write the step summary", async () => {
  const dir = mkdtempSync(join(tmpdir(), "summary-"));
  try {
    const cases = {
      success: {},
      failure: { webStatus: 500 },
      abort: { prod: { "greenroom-web": "reachable" } },
    };
    for (const [name, fly] of Object.entries(cases)) {
      const file = join(dir, `${name}.md`);
      await run({
        env: { GITHUB_STEP_SUMMARY: file },
        github: github([1], { [head(1)]: LIVE }),
        fly: { ...fly, states: [state({ stagedPrs: [1] })] },
      });
      const md = readFileSync(file, "utf8");
      assert.match(md, /^## Staging deploy\n/, name);
      assert.match(md, /### Merged PRs\n- #1 T1\n/, name);
      assert.equal(md.includes("- aborted: "), name === "abort", name);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("finalizeCancelled errors only this run's pending statuses", async () => {
  const pending = (url) => ({ state: "pending", target_url: url });
  const gh = fakeGithub([], {
    prs: [pr(1), pr(2), pr(3), pr(4, { isCrossRepository: true })],
    statuses: {
      [head(1)]: pending(RUN_URL),
      [head(2)]: pending("https://gh.invalid/o/r/actions/runs/6"),
      [head(3)]: pending(RUN_URL),
      [head(4)]: pending(RUN_URL),
      [MAIN]: pending(RUN_URL),
    },
    statusReadFails: [head(3)],
  });
  await finalizeCancelled({
    github: gh,
    env: {
      GITHUB_RUN_ID: "7",
      GITHUB_SERVER_URL: "https://gh.invalid",
      GITHUB_REPOSITORY: "o/r",
    },
  });
  const note = "run cancelled or timed out, see the run log";
  assert.deepEqual(gh.posts, [
    [head(1), "error", note],
    [MAIN, "error", note],
  ]);
});
