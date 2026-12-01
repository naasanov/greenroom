import assert from "node:assert/strict";
import { test } from "node:test";
import {
  conflictReason,
  descriptions,
  isStickyFailure,
  runUrl,
  truncate,
} from "./status.mjs";

test("descriptions have fixed prefixes", () => {
  assert.equal(descriptions.deploying(), "deploying");
  assert.equal(descriptions.live(), "live on staging");
  assert.equal(descriptions.failed("build"), "failed: build");
  assert.equal(descriptions.skipped("x"), "skipped: x");
});

test("descriptions are truncated to 140 characters", () => {
  assert.equal(truncate("a".repeat(200)).length, 140);
  assert.equal(descriptions.failed("b".repeat(300)).length, 140);
  assert.equal(truncate("short"), "short");
});

test("conflictReason lists files", () => {
  assert.equal(
    conflictReason("#3", ["a.ts", "b.ts"]),
    "conflicts with #3 in a.ts, b.ts",
  );
});

test("isStickyFailure only for failed: failures", () => {
  assert.equal(
    isStickyFailure({ state: "failure", description: "failed: build" }),
    true,
  );
  assert.equal(
    isStickyFailure({ state: "error", description: "failed: x" }),
    true,
  );
  assert.equal(
    isStickyFailure({ state: "failure", description: "skipped: x" }),
    false,
  );
  assert.equal(
    isStickyFailure({ state: "success", description: "failed: x" }),
    false,
  );
  assert.equal(isStickyFailure(undefined), false);
});

test("runUrl builds the run link", () => {
  assert.equal(
    runUrl({
      GITHUB_SERVER_URL: "https://github.com",
      GITHUB_REPOSITORY: "o/r",
      GITHUB_RUN_ID: "9",
    }),
    "https://github.com/o/r/actions/runs/9",
  );
  assert.equal(runUrl({}), undefined);
});
