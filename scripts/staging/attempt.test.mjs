// One test per branch of attempt().
import assert from "node:assert/strict";
import { test } from "node:test";
import { attempt } from "./deploy.mjs";
import { harness, head, MAIN, pr, SQL0, state } from "./fakes.mjs";
import { sha256 } from "./migration-state.mjs";
import { orphanMarker } from "./policy.mjs";

const M = "packages/db/migrations";

/** Runs one attempt over PRs as main() would set the run up. */
async function run(setup = {}, { prs = [pr(1), pr(2)], changed = [] } = {}) {
  const x = harness(setup);
  x.run.mainSha = MAIN;
  x.run.stagedNow = new Set(setup.stagedNow ?? prs.map((p) => p.number));
  x.go = (n = 1, pool = prs, st = setup.stateIn ?? state()) =>
    attempt(x.run, n, pool, new Set(changed), st);
  return x;
}

const deployed = (x) => x.of("fly", "deploy").map(([app]) => app);
const rolledBack = (x) => x.of("fly", "rollback").map(([app]) => app);
const numbers = (list) => list.map((p) => p.number);

test("success deploys api then web with the build args and image label", async () => {
  const x = await run({
    tree: {
      normalize: () => ({ bumps: [{ tag: "0001_a", from: 1, to: 2 }] }),
    },
  });
  const result = await x.go();
  assert.deepEqual(x.run.summary.bumps, ["0001_a: 1 -> 2"]);
  assert.equal(result.ok, true);
  assert.deepEqual(numbers(result.merged), [1, 2]);
  assert.deepEqual(deployed(x), ["api", "web"]);
  assert.deepEqual(x.of("fly", "deploy")[0][1], [
    "deploy",
    ".",
    "--app",
    "greenroom-staging-api",
    "--config",
    "infra/fly/staging.api.toml",
    "--dockerfile",
    "apps/api/Dockerfile",
    "--remote-only",
    "--wait-timeout",
    "10m",
    "--build-arg",
    "BUILD_SHA=buildsha",
    "--build-arg",
    "STAGED_PRS=1:head1,2:head2",
    "--image-label",
    "h-abc123",
  ]);
  assert.deepEqual(x.run.summary.deployed, ["api", "web"]);
  assert.deepEqual(x.run.summary.merged, ["#1 T1", "#2 T2"]);
  assert.equal(x.run.buildSha, "buildsha");
  assert.deepEqual([...x.run.everMerged], [1, 2]);
  assert.deepEqual(rolledBack(x), []);
});

test("the prod guard and main's tomls come before any deploy", async () => {
  const x = await run();
  await x.go();
  const order = x.events
    .map((e) => e.slice(0, 2).join(" "))
    .filter((e) => /status|installTomls|deploy/.test(e));
  assert.deepEqual(order, [
    "fly status",
    "fly status",
    "tree installTomls",
    "fly deploy",
    "fly deploy",
  ]);
});

test("an app whose input hash is live is not deployed", async () => {
  const x = await run({ fly: { releases: { api: "r/a:h-abc123" } } });
  assert.equal((await x.go()).ok, true);
  assert.deepEqual(deployed(x), ["web"]);
  assert.deepEqual(x.run.summary.notDeployed, ["api"]);
  // No api deploy means no migration check.
  assert.deepEqual(x.of("fly", "ssh"), []);
});

test("an unavailable input hash deploys without a label", async () => {
  const x = await run({
    tree: { hashes: { api: new Error("no turbo"), web: "not hex!" } },
    fly: { releases: { api: "r/a:h-abc123", web: "r/w:h-abc123" } },
  });
  await x.go();
  assert.deepEqual(deployed(x), ["api", "web"]);
  for (const [, args] of x.of("fly", "deploy"))
    assert.ok(!args.includes("--image-label"));
  assert.ok(x.logs.includes("input hash for api unavailable: no turbo"));
});

test("unreadable releases deploy the app and leave nothing to roll back to", async () => {
  const x = await run({
    fly: {
      releases: { api: new Error("boom") },
      deploys: { api: "fail" },
    },
  });
  assert.equal((await x.go()).failed, true);
  assert.ok(x.logs.includes("could not read releases for api: boom"));
  assert.ok(
    x.logs.includes(
      "warning: no previous image recorded for api; cannot roll back",
    ),
  );
  assert.deepEqual(rolledBack(x), []);
});

test("a failed api deploy rolls back api only, then rechecks health", async () => {
  const x = await run({ fly: { deploys: { api: "fail" } } }, { changed: [2] });
  const result = await x.go();
  assert.equal(result.failed, true);
  assert.equal(result.kind, "build");
  assert.deepEqual(result.changedMerged, [2]);
  assert.deepEqual(numbers(result.merged), [1, 2]);
  assert.deepEqual(deployed(x), ["api"]);
  assert.deepEqual(x.of("fly", "rollback")[0][1], [
    "deploy",
    ".",
    "--app",
    "greenroom-staging-api",
    "--config",
    "infra/fly/staging.api.toml",
    "--image",
    "r/greenroom-staging-api:h-0ld",
    "--wait-timeout",
    "10m",
  ]);
  assert.deepEqual(x.run.summary.deployed, []);
  assert.ok(x.logs.includes("attempt 1 failed: deploy of api failed"));
  assert.ok(x.logs.includes("health check after rollback: ok"));
});

test("a failed web deploy rolls back both attempted apps", async () => {
  const x = await run({ fly: { deploys: { web: "fail" } } });
  assert.equal((await x.go()).kind, "build");
  assert.deepEqual(rolledBack(x), ["api", "web"]);
  assert.deepEqual(x.run.summary.deployed, ["api"]);
});

test("a failed rollback is logged and the others still run", async () => {
  const x = await run({
    fly: { deploys: { web: "fail" }, rollbacks: { api: "fail" } },
  });
  assert.equal((await x.go()).failed, true);
  assert.deepEqual(rolledBack(x), ["api", "web"]);
  assert.ok(x.logs.includes("warning: rollback of api failed: command failed"));
});

test("an unhealthy app fails as a health check after ten tries", async () => {
  const x = await run({ fly: { webStatus: 500 } });
  const result = await x.go();
  assert.equal(result.kind, "health check");
  assert.deepEqual(rolledBack(x), ["api", "web"]);
  assert.deepEqual(x.sleeps, Array(20).fill(9000));
  assert.ok(
    x.logs.includes("health check after rollback failed: web status 500"),
  );
  assert.deepEqual(x.of("fly", "ssh"), []);
});

test("an unhealthy api never checks web", async () => {
  const x = await run({ fly: { apiHealth: "down" } });
  assert.equal((await x.go()).kind, "health check");
  assert.ok(!x.of("fly", "request").some(([to]) => to === "web"));
  assert.ok(
    x.logs.includes("health check after rollback failed: api unhealthy"),
  );
});

test("a health failure with nothing deployed rolls nothing back", async () => {
  const x = await run({
    fly: {
      releases: { api: "r/a:h-abc123", web: "r/w:h-abc123" },
      apiHealth: "down",
    },
  });
  assert.equal((await x.go()).kind, "health check");
  assert.deepEqual(rolledBack(x), []);
  assert.deepEqual(x.sleeps, Array(10).fill(9000));
  assert.ok(!x.logs.some((l) => l.startsWith("health check after rollback")));
});

test("an unapplied journal entry fails the migration check", async () => {
  const x = await run({
    tree: { journal: { "0000_init": SQL0, "0001_new": "-- new\n" } },
  });
  const result = await x.go();
  assert.equal(result.kind, "migration check");
  assert.deepEqual(rolledBack(x), ["api", "web"]);
  assert.ok(
    x.logs.includes("attempt 1 failed: migrations not applied: 0001_new"),
  );
});

test("an unreadable state after deploy fails as a migration check", async () => {
  const x = await run({ fly: { states: [new Error("ssh down")] } });
  assert.equal((await x.go()).kind, "migration check");
  assert.equal(x.of("fly", "ssh").length, 3);
  assert.deepEqual(rolledBack(x), ["api", "web"]);
});

test("rejected PRs get a failure and the tree is rebuilt without them", async () => {
  const x = await run({
    tree: {
      normalize: (_input, call) =>
        call === 1 ? { rejections: [{ number: 2, reason: "collides" }] } : {},
    },
  });
  const result = await x.go();
  assert.deepEqual(numbers(result.merged), [1]);
  assert.deepEqual(x.github.posts, [[head(2), "failure", "failed: collides"]]);
  assert.deepEqual(x.run.summary.rejected, ["#2: collides"]);
  assert.deepEqual(
    x.tree.calls.map((c) => numbers(c.prs)),
    [[1, 2], [1]],
  );
  assert.equal(x.of("git", "resetTree").length, 2);
});

// Current behavior: outside a dry run, the status post for a rejected PR that is not in
// the build throws a TypeError before the loop can finish.
test("a journal that keeps rejecting aborts before any deploy", async () => {
  const x = await run({
    tree: {
      normalize: () => ({ rejections: [{ number: 1, reason: "bad" }] }),
    },
  });
  await assert.rejects(() => x.go(1, [pr(1)]), TypeError);
  assert.deepEqual(deployed(x), []);
});

// A dry run posts no status, so the loop runs out of tries.
test("in a dry run a journal that keeps rejecting reports no merged tree", async () => {
  const x = await run({
    opts: { dryRun: true },
    tree: {
      normalize: () => ({ rejections: [{ number: 1, reason: "bad" }] }),
    },
  });
  await assert.rejects(
    () => x.go(1, [pr(1)]),
    /^Error: could not build a merged tree$/,
  );
  assert.equal(x.tree.calls.length, 2);
  assert.deepEqual(x.github.posts, []);
  assert.deepEqual(deployed(x), []);
});

test("an error before the first deploy throws instead of returning a failure", async () => {
  const x = await run({
    tree: {
      normalize: () => {
        throw new Error("journal broke");
      },
    },
  });
  await assert.rejects(() => x.go(), /journal broke/);
  assert.deepEqual(deployed(x), []);
  assert.deepEqual(rolledBack(x), []);
});

test("per-attempt summary fields reset; rejected and notes accumulate", async () => {
  const x = await run();
  Object.assign(x.run.summary, {
    deployed: ["old"],
    orphans: ["old"],
    rejected: ["kept"],
    notes: ["kept"],
  });
  await x.go();
  assert.deepEqual(x.run.summary.deployed, ["api", "web"]);
  assert.deepEqual(x.run.summary.orphans, []);
  assert.deepEqual(x.run.summary.rejected, ["kept"]);
  assert.deepEqual(x.run.summary.notes, ["kept"]);
});

test("a prod app the token can reach aborts with nothing deployed", async () => {
  const x = await run({ fly: { prod: { "greenroom-web": "reachable" } } });
  await assert.rejects(() => x.go(), /can reach production app greenroom-web/);
  assert.deepEqual(deployed(x), []);
});

test("an unclear prod probe is tried three times, then aborts", async () => {
  const x = await run({ fly: { prod: { "greenroom-fyi-api": "unknown" } } });
  await assert.rejects(
    () => x.go(),
    /could not confirm the Fly token is denied for greenroom-fyi-api/,
  );
  assert.equal(x.of("fly", "status").length, 3);
  assert.deepEqual(x.sleeps, [3000, 3000]);
  assert.deepEqual(deployed(x), []);
});

test("a probe that turns into a denial lets the deploy continue", async () => {
  const x = await run({
    fly: { prod: { "greenroom-web": ["unknown", "denied"] } },
  });
  assert.equal((await x.go()).ok, true);
});

test("a dry run plans without guard, releases, statuses or deploys", async () => {
  const x = await run({
    opts: { dryRun: true },
    tree: {
      normalize: (_i, call) =>
        call === 1 ? { rejections: [{ number: 2, reason: "bad" }] } : {},
    },
  });
  const result = await x.go();
  assert.deepEqual(result, {
    dryRun: true,
    mainSha: MAIN,
    buildSha: "buildsha",
    merged: [1],
    skipped: [],
    rejected: ["#2: bad"],
    bumps: [],
    orphans: [],
    apps: {
      api: { hash: "abc123", deploy: true },
      web: { hash: "abc123", deploy: true },
    },
  });
  assert.deepEqual(
    x.events.filter((e) => e[0] === "fly"),
    [],
  );
  assert.deepEqual(x.github.posts, []);
});

test("STAGING_DRY_RELEASES makes a dry run compare live releases", async () => {
  const x = await run({
    opts: { dryRun: true },
    env: { STAGING_DRY_RELEASES: "1" },
    fly: { releases: { api: "r/a:h-abc123" } },
  });
  const result = await x.go();
  assert.equal(result.apps.api.deploy, false);
  assert.equal(result.apps.web.deploy, true);
});

// ----- orphan attribution -----

const GONE = "-- gone\n";
const orphan = { hash: sha256(GONE), tag: "0009_gone" };
const orphanSetup = (extra = {}) => ({
  tree: { normalize: () => ({ orphans: [orphan] }) },
  stateIn: state({ stagedPrs: [7] }),
  stagedNow: [1],
  github: { files: { 7: [`${M}/0009_gone.sql`] } },
  ...extra,
});
const flags = (x) => x.events.filter((e) => e[0] === "github");

test("an orphan of a PR that left the staged set is flagged on its issues", async () => {
  const x = await run(orphanSetup(), { prs: [pr(1)] });
  await x.go();
  assert.deepEqual(x.run.summary.orphans, ["0009_gone from #7"]);
  assert.deepEqual(flags(x)[0], [
    "github",
    "label",
    107,
    "factory:needs-human",
  ]);
  assert.equal(flags(x)[1][1], "comment");
  assert.ok(flags(x)[1][3].startsWith(orphanMarker("0009_gone")));
});

test("an already commented orphan is labelled again but not re-commented", async () => {
  const x = await run(
    orphanSetup({
      github: {
        files: { 7: [`${M}/0009_gone.sql`] },
        comments: { 107: [orphanMarker("0009_gone")] },
      },
    }),
    { prs: [pr(1)] },
  );
  await x.go();
  assert.deepEqual(
    flags(x).map((e) => e[1]),
    ["label"],
  );
});

for (const [name, prs, setup] of [
  ["skipped", [pr(1), pr(7)], { git: { conflicts: { 7: ["a.txt"] } } }],
  ["excluded or not in the pool", [pr(1)], {}],
]) {
  test(`a still staged PR (${name}) owns no orphan; it gets a note`, async () => {
    const x = await run(orphanSetup({ ...setup, stagedNow: [1, 7] }), { prs });
    await x.go();
    assert.deepEqual(x.run.summary.orphans, []);
    assert.deepEqual(x.run.summary.notes, [
      "migration 0009_gone from #7 stays applied while #7 is not in the staged build",
    ]);
    assert.equal(x.run.appliedTags.get(7), "0009_gone");
    assert.deepEqual(flags(x), []);
  });
}

test("a PR merged by an earlier attempt counts as previous", async () => {
  const x = await run(orphanSetup({ stateIn: state(), stagedNow: [1, 7] }), {
    prs: [pr(1)],
  });
  x.run.everMerged.add(7);
  await x.go(2);
  assert.equal(x.run.appliedTags.get(7), "0009_gone");
});

test("a merged PR is no orphan candidate", async () => {
  const x = await run(orphanSetup({ stagedNow: [1, 7] }), {
    prs: [pr(1), pr(7)],
  });
  await x.go();
  assert.deepEqual(x.run.summary.orphans, ["0009_gone (no attributable PR)"]);
});

test("orphans without a tag or an owner are only listed", async () => {
  const x = await run(
    orphanSetup({
      tree: {
        normalize: () => ({
          orphans: [{ hash: "feedfacefeedface", tag: null }, orphan],
        }),
      },
      github: { files: { 7: new Error("GitHub 404") } },
    }),
    { prs: [pr(1)] },
  );
  await x.go();
  assert.deepEqual(x.run.summary.orphans, [
    "feedfacefeed (no tag)",
    "0009_gone (no attributable PR)",
  ]);
  assert.ok(x.logs.includes("warning: could not read files of #7: GitHub 404"));
  assert.deepEqual(flags(x), []);
});

test("a failed orphan flag is logged and the attempt goes on", async () => {
  const x = await run(
    orphanSetup({
      github: {
        files: { 7: [`${M}/0009_gone.sql`] },
        issues: { 7: new Error("GraphQL: no") },
      },
    }),
    { prs: [pr(1)] },
  );
  assert.equal((await x.go()).ok, true);
  assert.ok(
    x.logs.includes(
      "warning: flagging orphan 0009_gone for #7 failed: GraphQL: no",
    ),
  );
});

test("a dry run lists orphans without flagging them", async () => {
  const x = await run(orphanSetup({ opts: { dryRun: true } }), {
    prs: [pr(1)],
  });
  assert.deepEqual((await x.go()).orphans, ["0009_gone from #7"]);
  assert.deepEqual(flags(x), []);
});
