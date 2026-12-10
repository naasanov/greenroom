#!/usr/bin/env node
// Test-merges HEAD against main and every other staged PR. Needs GH_TOKEN and a clean tree.
// Usage: pnpm check:staged-conflicts
// Exit codes: 0 no conflicts, 1 conflicts, 2 a GitHub or git call failed, 3 uncommitted changes.
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { errLine, isResolvableMigrationConflict } from "./staging/policy.mjs";
import { run } from "./staging/ports/exec.mjs";
import { createGit, IDENTITY } from "./staging/ports/git.mjs";
import { createGithub } from "./staging/ports/github.mjs";
import { isCandidate } from "./staging/staged-set.mjs";

export const EXIT = { clean: 0, conflicts: 1, failed: 2, dirty: 3 };

const git = (cwd, ...args) =>
  run("git", ["-C", cwd, ...IDENTITY, ...args]).trimEnd();

/** Merges two commits without touching the checkout. */
function mergeTree(cwd, ours, theirs) {
  let out;
  try {
    out = git(
      cwd,
      "merge-tree",
      "--write-tree",
      "--name-only",
      "--no-messages",
      "-z",
      ours,
      theirs,
    );
  } catch (err) {
    // Status 1 means the merge ran and has conflicts.
    if (err.status !== 1 || !err.stdout) throw err;
    out = err.stdout;
  }
  const [tree, ...files] = out.split("\0").filter(Boolean);
  return { tree, files };
}

// Main plus one PR head, as staging builds it, so HEAD then merges from its real fork point. A PR's
// own conflicts with main stay as markers, which conflict again only where HEAD changes nearby.
function withMain(cwd, sha, mainSha) {
  const { tree, files } = mergeTree(cwd, sha, mainSha);
  const parents = ["-p", mainSha, "-p", sha];
  const commit = git(cwd, "commit-tree", tree, ...parents, "-m", "test merge");
  return { commit, files };
}

function currentBranch(cwd) {
  try {
    return git(cwd, "symbolic-ref", "--quiet", "--short", "HEAD");
  } catch (err) {
    if (err.status === 1) return null; // detached HEAD
    throw err;
  }
}

async function check({ cwd, repo, openPrs, log, error }) {
  const dirty = git(cwd, "status", "--porcelain", "--untracked-files=no");
  if (dirty) {
    error(
      `Refusing to run: uncommitted changes to tracked files. Only HEAD is checked, so commit or stash them first.\n${dirty}`,
    );
    return EXIT.dirty;
  }

  const port = createGit({ mainDir: cwd, mergedDir: cwd });
  const mainSha = port.fetchMain();
  const branch = currentBranch(cwd);
  const staged = (await openPrs())
    .filter((pr) => isCandidate(pr, repo))
    .sort((a, b) => a.number - b.number);
  const others = staged.filter((pr) => pr.headRefName !== branch);
  for (const pr of staged) {
    if (pr.headRefName === branch)
      log(`Skipping #${pr.number}: it is the current branch's PR.`);
  }
  for (const pr of others) port.fetchHead(pr);

  const head = git(cwd, "rev-parse", "HEAD");
  const regenerated = (file) =>
    isResolvableMigrationConflict(file, (f) => port.existsAt(mainSha, f));
  /** Labels the conflicts staging cannot resolve itself, and notes a merge that has no others. */
  const blocking = (label, files) => {
    const left = files.filter((f) => !regenerated(f));
    if (files.length > 0 && left.length === 0) {
      log(
        `Note: ${label} conflicts only in migration files that staging regenerates: ${files.join(", ")}`,
      );
    }
    return left.map((file) => `${label}: ${file}`);
  };
  const mainFiles = mergeTree(cwd, mainSha, head).files;
  const conflicts = blocking("main", mainFiles);

  for (const pr of others) {
    const label = `#${pr.number} (${pr.headRefName})`;
    const theirs = withMain(cwd, pr.headRefOid, mainSha);
    if (theirs.files.length > 0) {
      log(
        `Note: ${label} conflicts with main on its own in ${theirs.files.join(", ")}; only overlaps with HEAD's changes count.`,
      );
    }
    const { files } = mergeTree(cwd, theirs.commit, head);
    const own = files.filter((f) => !mainFiles.includes(f));
    conflicts.push(...blocking(label, own));
  }

  const checked = ["main", ...others.map((pr) => `#${pr.number}`)].join(", ");
  if (conflicts.length === 0) {
    log(`No conflicts between HEAD and ${checked}.`);
    return EXIT.clean;
  }
  error(
    `HEAD conflicts (checked ${checked}):\n${conflicts.map((c) => `  ${c}`).join("\n")}`,
  );
  return EXIT.conflicts;
}

/** Returns the exit code. openPrs lists the repo's open PRs into main. */
export async function checkStagedConflicts({
  cwd,
  repo,
  openPrs = createGithub(repo).openPrs,
  log = (line) => console.log(line),
  error = (line) => console.error(line),
}) {
  try {
    return await check({ cwd, repo, openPrs, log, error });
  } catch (err) {
    const detail = String(err?.stderr ?? "").trim();
    error(
      `Could not check for conflicts: ${errLine(err)}${detail ? `\n${detail}` : ""}`,
    );
    return EXIT.failed;
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  process.exitCode = await checkStagedConflicts({
    cwd: resolve(dirname(fileURLToPath(import.meta.url)), ".."),
    repo: process.env.GITHUB_REPOSITORY ?? "naasanov/greenroom",
  });
}
