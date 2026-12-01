import assert from "node:assert/strict";
import { test } from "node:test";
import { selectStaged } from "./staged-set.mjs";

const repo = "o/r";
const mk = (number, over = {}) => ({
  number,
  headRefOid: `sha${number}`,
  baseRefName: "main",
  isCrossRepository: false,
  headRepository: { nameWithOwner: repo },
  closingIssues: [
    { number: number + 100, labels: [{ name: "factory:in-staging" }] },
  ],
  ...over,
});
const nums = (r) => r.included.map((p) => p.number);

test("includes staged PRs sorted by number", () => {
  assert.deepEqual(nums(selectStaged([mk(5), mk(2)], new Map(), repo)), [2, 5]);
});

test("excludes fork PRs, non-main bases and PRs without an in-staging issue", () => {
  const prs = [
    mk(1, {
      isCrossRepository: true,
      headRepository: { nameWithOwner: "x/r" },
    }),
    mk(2, { baseRefName: "dev" }),
    mk(3, { closingIssues: [{ number: 1, labels: [{ name: "bug" }] }] }),
    mk(4, { closingIssues: [] }),
    mk(5),
  ];
  assert.deepEqual(nums(selectStaged(prs, new Map(), repo)), [5]);
});

test("a failed: status excludes the PR until its head changes", () => {
  const statuses = new Map([
    ["sha1", { state: "failure", description: "failed: build" }],
  ]);
  const r = selectStaged([mk(1), mk(2)], statuses, repo);
  assert.deepEqual(nums(r), [2]);
  assert.equal(r.excluded[0].pr.number, 1);
  const moved = selectStaged([mk(1, { headRefOid: "new" })], statuses, repo);
  assert.deepEqual(nums(moved), [1]);
});

test("a skipped: status does not exclude", () => {
  const statuses = new Map([
    [
      "sha1",
      { state: "failure", description: "skipped: conflicts with #2 in a" },
    ],
  ]);
  assert.deepEqual(nums(selectStaged([mk(1)], statuses, repo)), [1]);
});
