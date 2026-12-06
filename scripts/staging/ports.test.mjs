// The adapters turn port calls into exactly these commands and requests.
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createFly } from "./ports/fly.mjs";
import { createGit } from "./ports/git.mjs";
import { createGithub } from "./ports/github.mjs";
import { createTree } from "./ports/tree.mjs";

function recorder(answer = () => "") {
  const calls = [];
  const exec = (cmd, args, opts) => {
    calls.push(opts ? [cmd, args, opts] : [cmd, args]);
    return answer(args);
  };
  return { calls, exec };
}

const git = (answer) => {
  const r = recorder(answer);
  return {
    ...r,
    git: createGit({ mainDir: "/main", mergedDir: "/tmp/m", exec: r.exec }),
    // Arguments after "git -C <dir>" and the identity flags.
    short: () =>
      r.calls.map(([, a]) => {
        const rest = a.slice(2);
        while (rest[0] === "-c") rest.splice(0, 2);
        return `${a[1]} ${rest.join(" ")}`;
      }),
  };
};

test("merged tree commands carry the staging identity; main's do not", () => {
  const g = git();
  g.git.merge({ number: 3, headRefOid: "abc" });
  g.git.resetTree("m1");
  assert.deepEqual(g.calls[0][1].slice(0, 8), [
    "-C",
    "/tmp/m",
    "-c",
    "user.name=staging",
    "-c",
    "user.email=staging@greenroom.invalid",
    "-c",
    "commit.gpgsign=false",
  ]);
  assert.deepEqual(g.short(), [
    "/tmp/m merge --no-edit --no-ff -m Merge #3 abc",
    "/main worktree remove --force /tmp/m",
    "/main worktree add --detach /tmp/m m1",
  ]);
});

test("fetchHead falls back to the pull ref and verifies the SHA", () => {
  const answer = (args) => {
    if (args.includes("abc")) throw new Error("not allowed");
    return args.includes("rev-parse") ? "abc\n" : "";
  };
  const g = git(answer);
  g.git.fetchHead({ number: 3, headRefOid: "abc" });
  assert.deepEqual(g.short(), [
    "/main fetch --no-tags origin abc",
    "/main fetch --no-tags origin refs/pull/3/head",
    "/main rev-parse abc^{commit}",
  ]);
  const wrong = git(() => "other");
  assert.throws(
    () => wrong.git.fetchHead({ number: 3, headRefOid: "abc" }),
    /does not match/,
  );
});

test("diffs: main since the merge-base, the PR three-dot", () => {
  const g = git((args) => (args.includes("merge-base") ? "base\n" : "a\nb\n"));
  assert.deepEqual(g.git.mainChanges("m1", "h1"), ["a", "b"]);
  g.git.prChanges("m1", "h1");
  assert.deepEqual(g.short(), [
    "/main merge-base m1 h1",
    "/tmp/m diff --name-only base..m1",
    "/tmp/m diff --name-only m1...h1",
  ]);
});

test("commitDir commits only when something is staged", () => {
  const clean = git(() => "sha\n");
  assert.equal(clean.git.commitDir("d", "msg"), "sha");
  assert.ok(!clean.short().some((c) => c.includes("commit -m")));
  const dirty = git((args) => {
    if (args.includes("--quiet")) throw new Error("dirty");
    return "sha";
  });
  dirty.git.commitDir("d", "msg");
  assert.ok(dirty.short().includes("/tmp/m commit -m msg"));
});

test("fly commands, timeouts and the streamed deploy", () => {
  const out = recorder();
  const live = recorder();
  const fly = createFly({
    cwd: "/tmp/m",
    exec: out.exec,
    execInherit: live.exec,
  });
  fly.sshConsole("app", "cmd");
  fly.status("app");
  fly.releases("app");
  fly.deploy(["deploy", "."]);
  assert.deepEqual(out.calls, [
    [
      "flyctl",
      ["ssh", "console", "--app", "app", "-C", "cmd"],
      { timeout: 120000 },
    ],
    ["flyctl", ["status", "--app", "app", "--json"]],
    [
      "flyctl",
      ["releases", "--app", "app", "--image", "--json"],
      { timeout: 60000 },
    ],
  ]);
  assert.deepEqual(live.calls, [
    ["flyctl", ["deploy", "."], { cwd: "/tmp/m", stdio: "inherit" }],
  ]);
});

test("prFiles pages until a short batch, at most ten pages", async () => {
  const paths = [];
  const full = Array.from({ length: 100 }, (_, i) => ({ filename: `f${i}` }));
  const gh = createGithub("o/r", {
    rest: async (_method, path) => {
      paths.push(path);
      return paths.length === 2 ? [{ filename: "last" }] : full;
    },
  });
  assert.equal((await gh.prFiles(4)).length, 101);
  assert.equal(paths[1], "/repos/o/r/pulls/4/files?per_page=100&page=2");
  paths.length = 2;
  await gh.prFiles(4);
  assert.equal(paths.length, 12);
});

test("tree: runs main's tools over the merged tree and reads its files", () => {
  const root = mkdtempSync(join(tmpdir(), "tree-port-"));
  const mainDir = join(root, "main");
  const tmpDir = join(root, "tmp");
  const mergedDir = join(tmpDir, "merged");
  const put = (path, text) => {
    mkdirSync(join(path, ".."), { recursive: true });
    writeFileSync(path, text);
  };
  put(join(mainDir, "infra/fly/staging.api.toml"), "main toml");
  put(join(mainDir, "scripts/staging/migration-state.mjs"), "script");
  put(join(mergedDir, "infra/fly/staging.api.toml"), "merged toml");
  const migrations = join(mergedDir, "packages/db/migrations");
  put(join(migrations, "meta/_journal.json"), '{"entries":[{"tag":"0000_a"}]}');
  put(join(migrations, "0000_a.sql"), "-- a");

  const r = recorder((args) =>
    args.includes("normalize") ? 'log line\n{"ok":true}\n' : "abc\n",
  );
  const tree = createTree({ mainDir, mergedDir, tmpDir, exec: r.exec });
  const prs = [{ number: 1, ref: "h1" }];
  assert.deepEqual(tree.normalize({ prs, state: { a: 1 }, base: "m1" }), {
    ok: true,
  });
  const script = (name) => join(mainDir, "scripts/staging", name);
  assert.deepEqual(r.calls[0], [
    "node",
    [
      script("journal.mjs"),
      "normalize",
      "--tree",
      mergedDir,
      "--state",
      join(tmpDir, "state.json"),
      "--prs",
      join(tmpDir, "prs.json"),
      "--base",
      "m1",
    ],
  ]);
  assert.equal(readFileSync(join(tmpDir, "state.json"), "utf8"), '{"a":1}');
  assert.deepEqual(
    JSON.parse(readFileSync(join(tmpDir, "prs.json"), "utf8")),
    prs,
  );
  assert.equal(tree.inputHash("api"), "abc\n");
  assert.deepEqual(r.calls[1], [
    "node",
    [
      script("input-hash.mjs"),
      "--tree",
      mergedDir,
      "--app",
      "api",
      "--main",
      mainDir,
    ],
    { cwd: mainDir },
  ]);
  tree.installTomls(["api"]);
  assert.equal(
    readFileSync(join(mergedDir, "infra/fly/staging.api.toml"), "utf8"),
    "main toml",
  );
  assert.deepEqual(tree.journalTags(), ["0000_a"]);
  assert.equal(tree.migrationSql("0000_a"), "-- a");
  assert.equal(String(tree.migrationStateScript()), "script");
  tree.dispose();
  assert.equal(existsSync(tmpDir), false);
});

test("github: each port call hits its endpoint", async () => {
  const calls = [];
  const gh = createGithub("o/r", {
    rest: async (...args) => {
      calls.push(args);
      return { sha: "m1", head: { sha: "h1" } };
    },
    graphql: async (_query, variables) => {
      calls.push(["graphql", variables]);
      const nodes = [{ number: 5 }];
      return {
        repository: { pullRequest: { closingIssuesReferences: { nodes } } },
      };
    },
  });
  assert.equal(await gh.mainHead(), "m1");
  assert.equal(await gh.prHead(3), "h1");
  assert.deepEqual(await gh.closingIssues(3), [5]);
  await gh.addLabel(5, "l");
  await gh.comments(5);
  await gh.comment(5, "text");
  assert.deepEqual(calls, [
    ["GET", "/repos/o/r/commits/main"],
    ["GET", "/repos/o/r/pulls/3"],
    ["graphql", { owner: "o", name: "r", n: 3 }],
    ["POST", "/repos/o/r/issues/5/labels", { labels: ["l"] }],
    ["GET", "/repos/o/r/issues/5/comments?per_page=100"],
    ["POST", "/repos/o/r/issues/5/comments", { body: "text" }],
  ]);
});
