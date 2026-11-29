import assert from "node:assert/strict";
import { test } from "node:test";
import { isRelevant } from "./gate.mjs";

const repo = { full_name: "o/r" };
const pr = (over = {}) => ({
  action: "synchronize",
  repository: repo,
  pull_request: { head: { repo }, base: { ref: "main" } },
  ...over,
});
const inStaging = { closingIssueLabels: ["bug", "factory:in-staging"] };

test("push and workflow_dispatch are always relevant", () => {
  assert.equal(isRelevant("push", {}), true);
  assert.equal(isRelevant("workflow_dispatch", {}), true);
});

test("issues: only the in-staging label matters", () => {
  assert.equal(
    isRelevant("issues", { label: { name: "factory:in-staging" } }),
    true,
  );
  assert.equal(isRelevant("issues", { label: { name: "bug" } }), false);
});

test("pull_request_target: staged same-repo PR is relevant", () => {
  assert.equal(isRelevant("pull_request_target", pr(), inStaging), true);
  assert.equal(
    isRelevant("pull_request_target", pr({ action: "closed" }), inStaging),
    true,
  );
});

test("pull_request_target: PR without an in-staging issue is not", () => {
  assert.equal(
    isRelevant("pull_request_target", pr(), { closingIssueLabels: ["bug"] }),
    false,
  );
  assert.equal(isRelevant("pull_request_target", pr()), false);
});

test("pull_request_target: fork PR is not relevant", () => {
  const fork = pr({
    pull_request: {
      head: { repo: { full_name: "x/r" } },
      base: { ref: "main" },
    },
  });
  assert.equal(isRelevant("pull_request_target", fork, inStaging), false);
});

test("edited: title-only change is not relevant, base change is", () => {
  const title = pr({ action: "edited", changes: { title: { from: "a" } } });
  const base = pr({
    action: "edited",
    changes: { base: { ref: { from: "dev" } } },
  });
  assert.equal(isRelevant("pull_request_target", title, inStaging), false);
  assert.equal(isRelevant("pull_request_target", base, inStaging), true);
});

test("unknown events are not relevant", () => {
  assert.equal(isRelevant("schedule", {}), false);
});
