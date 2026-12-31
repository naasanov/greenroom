import assert from "node:assert/strict";
import { test } from "node:test";
import { excerpt, matchRun, parseArgs, preflight } from "./e2e-ci.mjs";

test("parses filters, project, grep and staging", () => {
  assert.deepEqual(parseArgs(["--", "auth.", "smoke.spec"]), {
    specs: ["auth.", "smoke.spec"],
    project: "desktop",
    grep: "",
    staging: false,
  });
  assert.deepEqual(
    parseArgs(["--project", "both", "-g", "signs in", "--staging"]),
    { specs: [], project: "both", grep: "signs in", staging: true },
  );
  assert.equal(parseArgs(["--project=mobile", "--grep=a=b"]).grep, "a=b");
});

test("rejects missing filters, unknown flags and bad projects", () => {
  for (const args of [
    [],
    ["--staging"],
    ["-g"],
    ["a", "--project=tablet"],
    ["a", "--workers=2"],
    ["a b"],
  ]) {
    assert.ok(parseArgs(args).error, args.join(" "));
  }
  assert.deepEqual(parseArgs(["--help"]), { help: true });
});

test("preflight requires a clean, pushed branch head", () => {
  const ok = { dirty: "", branch: "b", head: "abc", remoteHead: "abc" };
  assert.equal(preflight(ok), null);
  assert.match(preflight({ ...ok, dirty: " M x" }), /uncommitted/);
  assert.match(preflight({ ...ok, branch: "" }), /detached/);
  assert.match(preflight({ ...ok, remoteHead: "" }), /not on origin/);
  assert.match(preflight({ ...ok, remoteHead: "def" }), /push/);
});

test("matches a run by its request id only", () => {
  const runs = [
    { databaseId: 1, displayTitle: "E2E targeted other (desktop)" },
    { databaseId: 2, displayTitle: "E2E targeted mine (both)" },
  ];
  assert.equal(matchRun(runs, "mine").databaseId, 2);
  assert.equal(matchRun(runs, "min"), undefined);
});

test("excerpt keeps failing tests once, with their error and totals", () => {
  const line = (text) => `job\tstep\t2026-01-01T00:00:00.000Z ${text}`;
  const log = [
    "noise",
    "  1) [desktop] › tests/a.spec.ts:3:1 › breaks ─────",
    "",
    "    Error: expected 1",
    "  1) [desktop] › tests/a.spec.ts:3:1 › breaks ─────",
    "  1 failed",
  ]
    .map(line)
    .join("\n");
  const out = excerpt(log);
  assert.equal(out.match(/^\[desktop\] › tests\/a\.spec\.ts/gm).length, 1);
  assert.match(out, /Error: expected 1/);
  assert.match(out, /1 failed/);
  assert.doesNotMatch(out, /noise|job\tstep/);
  const setup = [
    "##[error]command exited (1)",
    "Error: No tests found.",
    "##[error]Process completed with exit code 1.",
    "teardown",
  ];
  assert.equal(
    excerpt(setup.map(line).join("\n")),
    setup.slice(0, 3).join("\n"),
  );
});
