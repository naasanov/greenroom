import assert from "node:assert/strict";
import { test } from "node:test";
import { ciCommand, decide, hasSpecFilter } from "./e2e-guard.mjs";

const local = (...args) => decide(args, {});

test("refuses empty and flag-only runs when CI is unset", () => {
  for (const args of [
    [],
    ["--"],
    ["--project=desktop"],
    ["--workers=2", "--reporter=list"],
    ["--project", "desktop"],
    ["--project", "desktop", "mobile", "--workers", "2"],
    ["--project", "desktop", "smoke.spec"],
    ["--", "--reporter", "list", "--headed"],
  ]) {
    const result = local(...args);
    assert.equal(result.ok, false, args.join(" "));
    assert.match(result.message, /pnpm test:e2e -- <area>- smoke\.spec/);
  }
});

test("accepts a spec filter or grep", () => {
  for (const args of [
    ["events-", "smoke.spec"],
    ["--project=desktop", "tests/auth.spec.ts:12"],
    ["smoke.spec", "--project", "desktop"],
    ["-g", "name"],
    ["--grep=name"],
    ["--grep", "name"],
    ["-gname"],
    ["--reporter", "list", "events-"],
  ]) {
    assert.equal(local(...args).ok, true, args.join(" "));
  }
});

test("a flag value is not mistaken for a filter", () => {
  assert.equal(hasSpecFilter(["--reporter", "list"]), false);
  assert.equal(hasSpecFilter(["-j", "2", "--retries", "1"]), false);
  assert.equal(hasSpecFilter(["--grep-invert", "slow"]), false);
});

test("strips literal -- so filters still reach Playwright", () => {
  const result = local("--", "events-", "smoke.spec");
  assert.deepEqual(result, { ok: true, args: ["events-", "smoke.spec"] });
});

test("--list and --help are allowed unfiltered", () => {
  assert.equal(local("--list").ok, true);
  assert.equal(local("--project=desktop", "--list").ok, true);
  assert.equal(local("--help").ok, true);
});

test("CI set leaves every invocation untouched", () => {
  const env = { CI: "true" };
  assert.deepEqual(decide([], env), { ok: true, args: [] });
  const shard = [
    "--project=desktop",
    "tests/a.spec.ts",
    "--reporter=github,html,json",
    "--grep-invert=x",
  ];
  assert.deepEqual(decide(shard, env).args, shard);
  const quarantine = [
    "--project=mobile",
    "tests/a.spec.ts",
    "--grep=x",
    "--retries=1",
  ];
  assert.deepEqual(decide(quarantine, env).args, quarantine);
});

test("the factory refuses a filtered local run and prints the CI command", () => {
  const env = { FACTORY: "1" };
  const result = decide(["--", "events-", "--project=desktop"], env);
  assert.equal(result.ok, false);
  assert.match(
    result.message,
    /pnpm test:e2e:ci -- events- --project=desktop\n/,
  );
  assert.equal(decide([], env).ok, false);
});

test("E2E_LOCAL=1, CI, --list and help pass on the factory", () => {
  const env = { FACTORY: "1", E2E_LOCAL: "1" };
  assert.equal(decide(["events-"], env).ok, true);
  assert.equal(decide([], env).ok, false);
  assert.equal(decide([], { FACTORY: "1", CI: "true" }).ok, true);
  assert.equal(decide(["--list"], { FACTORY: "1" }).ok, true);
  assert.equal(decide(["-h"], { FACTORY: "1" }).ok, true);
});

test("the CI command carries projects, grep and the staging build", () => {
  assert.equal(
    ciCommand(["a.spec", "--project", "desktop", "mobile", "-g", "it's on"], {
      NEXT_PUBLIC_STAGING: "1",
    }),
    `pnpm test:e2e:ci -- a.spec --project=both -g 'it'\\''s on' --staging`,
  );
  assert.equal(ciCommand(["--grep=x"], {}), "pnpm test:e2e:ci -- -g x");
  assert.equal(ciCommand([], {}), "pnpm test:e2e:ci -- <area>-");
});
