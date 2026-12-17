#!/usr/bin/env node
// Test-merges HEAD against main and every other staged PR. Needs GH_TOKEN and a clean tree.
// Usage: pnpm check:staged-conflicts
// Exit codes: 0 no conflicts, 1 conflicts, 2 a GitHub or git call failed, 3 uncommitted changes.
// Unlike staging: HEAD always merges last, no failure is sticky across runs (nothing is excluded
// for failing before), and migration normalization and orphan handling are not run.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { mergeStaged } from "./staging/merge-rule.mjs";
import { errLine, isResolvableMigrationConflict } from "./staging/policy.mjs";
import { run } from "./staging/ports/exec.mjs";
import { createGit, IDENTITY } from "./staging/ports/git.mjs";
import { createGithub } from "./staging/ports/github.mjs";
import { isCandidate } from "./staging/staged-set.mjs";

export const EXIT = { clean: 0, conflicts: 1, failed: 2, dirty: 3 };

const git = (cwd, ...args) =>
  run("git", ["-C", cwd, ...IDENTITY, ...args]).trimEnd();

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

  // The merge runs in a scratch worktree, so the checkout is never touched.
  const scratch = mkdtempSync(join(tmpdir(), "staged-conflicts-"));
  const port = createGit({ mainDir: cwd, mergedDir: join(scratch, "tree") });
  try {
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

    // HEAD merges last, so it meets the tree staging builds from main and every other staged PR.
    const self = {
      number: "HEAD",
      label: "HEAD",
      headRefOid: git(cwd, "rev-parse", "HEAD"),
      local: true,
    };
    const { skipped, resolved } = mergeStaged(port, mainSha, [...others, self]);
    const fetchFailure = skipped.find((s) => s.fetchError);
    if (fetchFailure) throw fetchFailure.fetchError;

    const named = new Map(
      others.map((pr) => [
        `#${pr.number}`,
        `#${pr.number} (${pr.headRefName})`,
      ]),
    );
    const nameOf = (label) => named.get(label) ?? label;
    const regenerated = (file) =>
      isResolvableMigrationConflict(file, (f) => port.existsAt(mainSha, f));

    for (const { pr, hit } of skipped) {
      if (pr === self) continue;
      const label = nameOf(`#${pr.number}`);
      const withWhat = hit
        ? hit.label === "main"
          ? "main on its own"
          : nameOf(hit.label)
        : "an earlier change";
      log(
        `Note: ${label} conflicts with ${withWhat}${hit ? ` in ${hit.files.join(", ")}` : ""} and staging skips it, so it is not checked against HEAD.`,
      );
    }
    for (const { pr, files, attribute } of resolved) {
      if (pr !== self) continue;
      const label = nameOf(attribute()?.label ?? "an earlier change");
      log(
        `Note: ${label} conflicts only in migration files that staging regenerates: ${files.join(", ")}`,
      );
    }

    const checked = ["main", ...others.map((pr) => `#${pr.number}`)].join(", ");
    const blocked = skipped.find((s) => s.pr === self);
    if (blocked && blocked.files.length === 0)
      throw new Error("Merging HEAD failed without conflicted files");
    const conflicts = (blocked?.files ?? [])
      .filter((file) => !regenerated(file))
      .map((file) => {
        const label = blocked.hit?.files.includes(file)
          ? nameOf(blocked.hit.label)
          : "staged tree";
        return `${label}: ${file}`;
      });
    if (conflicts.length === 0) {
      log(`No conflicts between HEAD and ${checked}.`);
      return EXIT.clean;
    }
    error(
      `HEAD conflicts (checked ${checked}):\n${conflicts.map((c) => `  ${c}`).join("\n")}`,
    );
    return EXIT.conflicts;
  } finally {
    // Cleanup problems must not replace the check's result.
    try {
      port.removeTree();
      rmSync(scratch, { recursive: true, force: true });
    } catch {}
  }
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
