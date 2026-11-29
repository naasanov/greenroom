import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeJournal, sha256 } from "./journal.mjs";

const entry = (idx, tag, when) => ({
  idx,
  version: "7",
  when,
  tag,
  breakpoints: true,
});
const mainEntries = [entry(0, "0000_init", 1000), entry(1, "0001_a", 2000)];
const mainSqlByTag = { "0000_init": "init", "0001_a": "a" };
const emptyState = { applied: [], deployed: [], stagedPrs: [] };
const prOf = (number, tag, when, sql) => ({
  number,
  entries: [...mainEntries, entry(2, tag, when)],
  sqlByTag: { ...mainSqlByTag, [tag]: sql },
});
const run = (prs, state = emptyState, extra = {}) =>
  normalizeJournal({ mainEntries, mainSqlByTag, prs, state, ...extra });
const appliedOf = (...pairs) =>
  pairs.map(([sql, created_at]) => ({ hash: sha256(sql), created_at }));

test("no PR migrations passes main through", () => {
  const r = run([{ number: 1, entries: mainEntries, sqlByTag: mainSqlByTag }]);
  assert.deepEqual(r.entries, mainEntries);
  assert.deepEqual(r.rejections, []);
  assert.deepEqual(r.bumps, []);
});

test("PR migration newer than main keeps its when", () => {
  const r = run([prOf(1, "0002_x", 5000, "x")]);
  assert.equal(r.entries[2].when, 5000);
  assert.deepEqual(r.bumps, []);
});

test("PR migration older than an applied PR migration is bumped", () => {
  const state = {
    applied: appliedOf(["init", 1000], ["a", 2000], ["y", 9000]),
    deployed: [{ tag: "0002_y", hash: sha256("y") }],
    stagedPrs: [2],
  };
  const r = run(
    [prOf(2, "0002_y", 9000, "y"), prOf(3, "0003_z", 4000, "z")].map((p, i) =>
      i === 1
        ? {
            ...p,
            entries: [...p.entries.slice(0, 2), entry(2, "0003_z", 4000)],
          }
        : p,
    ),
    state,
  );
  const z = r.entries.find((e) => e.tag === "0003_z");
  assert.equal(z.when, 9001);
  assert.deepEqual(r.bumps, [{ tag: "0003_z", from: 4000, to: 9001 }]);
  assert.equal(r.entries.find((e) => e.tag === "0002_y").when, 9000);
});

test("unapplied main entry older than an applied PR migration is bumped", () => {
  const state = {
    applied: appliedOf(["init", 1000], ["y", 9000]),
    deployed: [{ tag: "0002_y", hash: sha256("y") }],
    stagedPrs: [2],
  };
  const r = run([prOf(2, "0002_y", 9000, "y")], state);
  assert.equal(r.entries[1].tag, "0001_a");
  assert.equal(r.entries[1].when, 9001);
  assert.equal(r.entries[2].when, 9000);
  assert.deepEqual(r.bumps, [{ tag: "0001_a", from: 2000, to: 9001 }]);
});

test("later unapplied entries stay above earlier bumped ones", () => {
  const state = {
    applied: appliedOf(["init", 1000], ["a", 2000], ["y", 9000]),
    deployed: [],
    stagedPrs: [],
  };
  const p = {
    number: 4,
    entries: [
      ...mainEntries,
      entry(2, "0002_p", 3000),
      entry(3, "0003_q", 3500),
    ],
    sqlByTag: { ...mainSqlByTag, "0002_p": "p", "0003_q": "q" },
  };
  const r = run([p], state);
  assert.deepEqual(
    r.entries.slice(2).map((e) => e.when),
    [9001, 9002],
  );
});

test("same tag with different SQL in two PRs rejects the later PR", () => {
  const r = run([prOf(1, "0002_x", 5000, "x1"), prOf(2, "0002_x", 6000, "x2")]);
  assert.deepEqual(r.rejections, [
    { number: 2, reason: "migration 0002_x collides with #1" },
  ]);
  assert.equal(r.entries.length, 3);
  assert.equal(r.sqlByTag["0002_x"], "x1");
});

test("stacked PRs with the same tag and SQL are deduped", () => {
  const r = run([prOf(1, "0002_x", 5000, "x"), prOf(2, "0002_x", 5000, "x")]);
  assert.deepEqual(r.rejections, []);
  assert.equal(r.entries.length, 3);
});

test("migration edited after staging is rejected", () => {
  const state = {
    applied: appliedOf(["init", 1000], ["a", 2000], ["x-old", 5000]),
    deployed: [{ tag: "0002_x", hash: sha256("x-old") }],
    stagedPrs: [1],
  };
  const r = run([prOf(1, "0002_x", 5000, "x-new")], state);
  assert.deepEqual(r.rejections, [
    { number: 1, reason: "migration 0002_x edited after staging" },
  ]);
  assert.equal(r.entries.length, 2);
});

test("a PR editing an unapplied main migration replaces its SQL in place", () => {
  const p = {
    number: 5,
    entries: mainEntries,
    sqlByTag: { ...mainSqlByTag, "0001_a": "a2" },
  };
  const r = run([p]);
  assert.equal(r.sqlByTag["0001_a"], "a2");
  assert.equal(r.entries.length, 2);
});

test("main entry that differs from what staging applied throws", () => {
  const state = {
    applied: appliedOf(["a-old", 2000]),
    deployed: [{ tag: "0001_a", hash: sha256("a-old") }],
    stagedPrs: [],
  };
  assert.throws(() => run([], state), /0001_a/);
});

test("orphans are applied hashes with no merged entry, tagged via deployed", () => {
  const state = {
    applied: appliedOf(["init", 1000], ["gone", 7000], ["unknown", 8000]),
    deployed: [{ tag: "0002_gone", hash: sha256("gone") }],
    stagedPrs: [9],
  };
  const r = run([], state);
  assert.deepEqual(r.orphans, [
    { hash: sha256("gone"), tag: "0002_gone" },
    { hash: sha256("unknown"), tag: null },
  ]);
  assert.equal(r.entries.find((e) => e.tag === "0001_a").when, 8001);
});

test("null state throws", () => {
  assert.throws(() => run([], null), /migration state is required/);
});

test("idx is contiguous across merged PRs", () => {
  const r = run([prOf(1, "0002_x", 5000, "x"), prOf(2, "0003_y", 6000, "y")]);
  assert.deepEqual(
    r.entries.map((e) => e.idx),
    [0, 1, 2, 3],
  );
});

test("stale PR that did not change main's migration does not edit it", () => {
  const main2 = { ...mainSqlByTag, "0001_a": "a2" };
  const state = {
    applied: appliedOf(["init", 1000], ["a2", 2000]),
    deployed: [{ tag: "0001_a", hash: sha256("a2") }],
    stagedPrs: [],
  };
  const p = {
    number: 5,
    entries: mainEntries,
    sqlByTag: mainSqlByTag,
    changedTags: [],
  };
  const r = normalizeJournal({
    mainEntries,
    mainSqlByTag: main2,
    prs: [p],
    state,
  });
  assert.deepEqual(r.rejections, []);
  assert.equal(r.sqlByTag["0001_a"], "a2");
});

test("PR that changed main's unapplied migration still edits it", () => {
  const p = {
    number: 5,
    entries: mainEntries,
    sqlByTag: { ...mainSqlByTag, "0001_a": "a2" },
    changedTags: ["0001_a"],
  };
  const r = run([p]);
  assert.equal(r.sqlByTag["0001_a"], "a2");
});
