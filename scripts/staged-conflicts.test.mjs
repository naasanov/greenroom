// Runs the check against throwaway repos: a bare origin, a checkout and a PR author's clone.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { checkStagedConflicts, EXIT } from "./staged-conflicts.mjs";
import { mergeStaged } from "./staging/merge-rule.mjs";
import { createGit } from "./staging/ports/git.mjs";

const REPO = "o/r";
const JOURNAL = "packages/db/migrations/meta/_journal.json";
const BASE = "one\ntwo\nthree\nfour\nfive\nsix\nseven\neight\nnine\n";
const edit = (line, text) => BASE.replace(`${line}\n`, `${text}\n`);

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "staged-conflicts-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const origin = join(root, "origin.git");
  const work = join(root, "work");
  const author = join(root, "author");

  const git = (dir, ...args) =>
    execFileSync(
      "git",
      [
        "-C",
        dir,
        "-c",
        "user.name=t",
        "-c",
        "user.email=t@t.invalid",
        "-c",
        "commit.gpgsign=false",
        ...args,
      ],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    ).trim();
  const commit = (dir, files) => {
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), text);
    }
    git(dir, "add", "-A");
    git(dir, "commit", "-m", "c");
    return git(dir, "rev-parse", "HEAD");
  };

  git(root, "init", "--bare", "-b", "main", origin);
  git(root, "clone", origin, author);
  git(author, "checkout", "-b", "main");
  commit(author, { "a.txt": BASE, "b.txt": BASE, [JOURNAL]: BASE });
  git(author, "push", "origin", "main");
  git(root, "clone", origin, work);
  git(work, "checkout", "-b", "mine");

  const prs = [];
  const x = {
    work,
    git,
    prs,
    mine: (files) => commit(work, files),
    pushMain(files) {
      git(author, "checkout", "main");
      commit(author, files);
      git(author, "push", "origin", "main");
    },
    /** Pushes a PR branch off the author's main that the checkout has not fetched. */
    pushPr(number, files, extra = {}) {
      const branch = `pr-${number}`;
      git(author, "checkout", "-B", branch, "main");
      const sha = commit(author, files);
      git(author, "push", "-f", "origin", branch);
      prs.push({
        number,
        headRefName: branch,
        headRefOid: sha,
        baseRefName: "main",
        isCrossRepository: false,
        headRepository: { nameWithOwner: REPO },
        closingIssues: [
          { number: 100, labels: [{ name: "factory:in-staging" }] },
        ],
        ...extra,
      });
    },
    async check(opts = {}) {
      const out = [];
      const code = await checkStagedConflicts({
        cwd: work,
        repo: REPO,
        openPrs: async () => prs,
        log: (line) => out.push(line),
        error: (line) => out.push(line),
        ...opts,
      });
      return { code, out: out.join("\n") };
    },
  };
  return x;
}

test("a conflict with a staged PR fetched on demand names the PR and file", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "mine"), "b.txt": edit("two", "mine") });
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  x.pushPr(8, { "b.txt": edit("eight", "theirs") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.conflicts);
  assert.match(out, /#7 \(pr-7\): a\.txt/);
  assert.doesNotMatch(out, /b\.txt|main:|#8 \(/);
});

test("separate edits to shared files do not conflict", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "mine") });
  x.pushPr(7, { "a.txt": edit("eight", "theirs") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.clean);
  assert.match(out, /No conflicts between HEAD and main, #7\./);
});

test("uncommitted tracked changes are refused before any lookup", async (t) => {
  const x = setup(t);
  const openPrs = async () => assert.fail("looked up PRs");
  writeFileSync(join(x.work, "a.txt"), "edited\n");
  for (const stage of [false, true]) {
    if (stage) x.git(x.work, "add", "a.txt");
    const { code, out } = await x.check({ openPrs });
    assert.equal(code, EXIT.dirty);
    assert.match(out, /uncommitted changes[\s\S]*a\.txt/);
  }
});

test("untracked files do not make the tree dirty", async (t) => {
  const x = setup(t);
  writeFileSync(join(x.work, "scratch.txt"), "x\n");
  assert.equal((await x.check()).code, EXIT.clean);
});

test("the current branch's own PR is skipped", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "amended") });
  x.pushPr(7, { "a.txt": edit("two", "pushed") }, { headRefName: "mine" });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.clean);
  assert.match(out, /Skipping #7/);
});

test("PRs outside the staged set are ignored", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "mine") });
  const theirs = { "a.txt": edit("two", "theirs") };
  x.pushPr(7, theirs, { closingIssues: [{ number: 1, labels: [] }] });
  x.pushPr(8, theirs, { isCrossRepository: true });
  x.pushPr(9, theirs, { baseRefName: "other" });
  assert.equal((await x.check()).code, EXIT.clean);
});

test("a PR's own conflict with main is not blamed on HEAD", async (t) => {
  const x = setup(t);
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  x.pushMain({ "a.txt": edit("two", "newer main") });
  x.git(x.work, "pull", "origin", "main");
  x.mine({ "a.txt": edit("two", "newer main").replace("eight", "mine") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.clean, out);
  assert.match(out, /#7 \(pr-7\) conflicts with main on its own in a\.txt/);
});

test("a PR that conflicts with main is skipped as staging skips it, even where HEAD overlaps", async (t) => {
  const x = setup(t);
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  x.pushMain({ "a.txt": edit("two", "newer main") });
  x.git(x.work, "pull", "origin", "main");
  x.mine({ "a.txt": edit("two", "mine") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.clean, out);
  assert.match(out, /#7 \(pr-7\) conflicts with main on its own in a\.txt/);
});

test("staged PRs that conflict with each other do not block HEAD", async (t) => {
  const x = setup(t);
  x.mine({ "b.txt": edit("two", "mine") });
  x.pushPr(7, { "a.txt": edit("two", "seven") });
  x.pushPr(8, { "a.txt": edit("two", "eight") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.clean, out);
  assert.match(out, /#8 \(pr-8\) conflicts with #7 \(pr-7\) in a\.txt/);
});

test("HEAD gets the same verdict as the staging merge rule", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "mine") });
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  const { code } = await x.check();
  const root = mkdtempSync(join(tmpdir(), "rule-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const port = createGit({ mainDir: x.work, mergedDir: join(root, "tree") });
  const head = x.git(x.work, "rev-parse", "HEAD");
  const self = { number: "HEAD", label: "HEAD", headRefOid: head, local: true };
  const { skipped } = mergeStaged(port, port.fetchMain(), [...x.prs, self]);
  port.removeTree();
  assert.equal(code, EXIT.conflicts);
  assert.deepEqual(
    skipped.map((s) => [s.pr.number, s.hit?.label]),
    [["HEAD", "#7"]],
  );
});

test("a conflict with the freshly fetched main is reported as main's", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "mine") });
  x.pushPr(7, { "b.txt": edit("two", "theirs") });
  x.pushMain({ "a.txt": edit("two", "newer main") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.conflicts);
  assert.match(out, /main: a\.txt/);
  assert.doesNotMatch(out, /#7 \(/);
});

test("a PR editing lines from a squash-merged parent branch conflicts", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "draft") });
  x.mine({ "a.txt": edit("two", "parent") });
  x.mine({ "b.txt": edit("eight", "child") });
  x.pushMain({ "a.txt": edit("two", "parent") });
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.conflicts, out);
  assert.match(out, /main: a\.txt/);
});

test("a PR editing next to a fix that HEAD and main share conflicts", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "fix"), "b.txt": edit("eight", "mine") });
  x.pushMain({ "a.txt": edit("two", "fix") });
  x.pushPr(7, { "a.txt": edit("two", "fix").replace("three", "theirs") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.conflicts, out);
  assert.match(out, /main: a\.txt/);
});

test("a file that conflicts with main is not also blamed on a PR", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "mine") });
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  x.pushMain({ "a.txt": edit("two", "newer main") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.conflicts, out);
  assert.match(out, /main: a\.txt/);
  assert.doesNotMatch(out, /#7 \(pr-7\): a\.txt/);
});

test("a branch stacked on a staged PR does not conflict with it", async (t) => {
  const x = setup(t);
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  x.git(x.work, "fetch", "origin", "pr-7");
  x.git(x.work, "reset", "--hard", "FETCH_HEAD");
  x.mine({ "a.txt": edit("two", "mine on top") });
  assert.equal((await x.check()).code, EXIT.clean);
});

test("a conflict only in the migration journal is left to staging", async (t) => {
  const x = setup(t);
  x.mine({ [JOURNAL]: edit("two", "mine") });
  x.pushPr(7, { [JOURNAL]: edit("two", "theirs") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.clean);
  assert.match(out, /migration files that staging regenerates/);
});

test("a migration journal conflict with main is left to staging", async (t) => {
  const x = setup(t);
  x.mine({ [JOURNAL]: edit("two", "mine") });
  x.pushPr(7, { "b.txt": edit("two", "theirs") });
  x.pushMain({ [JOURNAL]: edit("two", "newer main") });
  const { code, out } = await x.check();
  assert.equal(code, EXIT.clean, out);
  assert.match(out, /main conflicts only in migration files/);
  assert.doesNotMatch(out, /#7 \(pr-7\) conflicts only/);
});

test("a HEAD merge that fails without conflicted files fails the check", async (t) => {
  const x = setup(t);
  x.mine({ "a.txt": edit("two", "mine") });
  const hook = join(x.work, ".git", "hooks", "pre-merge-commit");
  writeFileSync(hook, "#!/bin/sh\nexit 1\n");
  chmodSync(hook, 0o755);
  const { code, out } = await x.check();
  assert.equal(code, EXIT.failed);
  assert.match(out, /without conflicted files/);
});

test("a GitHub failure has its own exit code", async (t) => {
  const x = setup(t);
  const openPrs = async () => {
    throw new Error("GitHub POST /graphql failed: 502");
  };
  const { code, out } = await x.check({ openPrs });
  assert.equal(code, EXIT.failed);
  assert.match(out, /502/);
});

test("a git failure has its own exit code", async (t) => {
  const x = setup(t);
  x.pushPr(7, { "a.txt": edit("two", "theirs") });
  x.prs[0].headRefOid = "0".repeat(40);
  assert.equal((await x.check()).code, EXIT.failed);
  x.git(x.work, "remote", "set-url", "origin", join(x.work, "missing"));
  assert.equal((await x.check()).code, EXIT.failed);
});

test("exit codes are distinct", () => {
  assert.equal(new Set(Object.values(EXIT)).size, 4);
  assert.equal(EXIT.clean, 0);
});
