// Git port: main's checkout and the merged worktree built from it.
import { run } from "./exec.mjs";

export const IDENTITY = [
  "-c",
  "user.name=staging",
  "-c",
  "user.email=staging@greenroom.invalid",
  "-c",
  "commit.gpgsign=false",
];

export function createGit({ mainDir, mergedDir, exec = run }) {
  const main = (args) => exec("git", ["-C", mainDir, ...args]).trim();
  const merged = (args) =>
    exec("git", ["-C", mergedDir, ...IDENTITY, ...args]).trim();
  const lines = (out) => out.split("\n").filter(Boolean);
  const exists = (spec) => {
    try {
      merged(["cat-file", "-e", spec]);
      return true;
    } catch {
      return false;
    }
  };
  const diffNames = (range) => lines(merged(["diff", "--name-only", range]));
  const removeWorktree = () => {
    try {
      main(["worktree", "remove", "--force", mergedDir]);
    } catch {}
  };

  return {
    /** Fetches origin's main and returns its SHA. */
    fetchMain() {
      main([
        "fetch",
        "--no-tags",
        "origin",
        "+refs/heads/main:refs/remotes/origin/main",
      ]);
      return main(["rev-parse", "refs/remotes/origin/main"]);
    },
    /** Recreates the merged worktree, detached at sha. */
    resetTree(sha) {
      removeWorktree();
      main(["worktree", "add", "--detach", mergedDir, sha]);
    },
    removeTree() {
      removeWorktree();
      try {
        main(["worktree", "prune"]);
      } catch {}
    },
    /** Fetches the PR head by SHA, else by pull ref, and checks it is that commit. */
    fetchHead(pr) {
      try {
        main(["fetch", "--no-tags", "origin", pr.headRefOid]);
      } catch {
        main(["fetch", "--no-tags", "origin", `refs/pull/${pr.number}/head`]);
      }
      if (main(["rev-parse", `${pr.headRefOid}^{commit}`]) !== pr.headRefOid) {
        throw new Error("fetched SHA does not match headRefOid");
      }
    },
    /** Throws when the merge conflicts. */
    merge(pr) {
      merged([
        "merge",
        "--no-edit",
        "--no-ff",
        "-m",
        `Merge #${pr.number}`,
        pr.headRefOid,
      ]);
    },
    conflicts: () => lines(merged(["diff", "--name-only", "--diff-filter=U"])),
    existsAt: (rev, file) => exists(`${rev}:${file}`),
    /** True when a conflicted file has our side (index stage 2). */
    inOurs: (file) => exists(`:2:${file}`),
    keepOurs(file) {
      merged(["checkout", "--ours", "--", file]);
      merged(["add", "--", file]);
    },
    removeFile(file) {
      merged(["rm", "-f", "--", file]);
    },
    commitMerge() {
      merged(["commit", "--no-edit"]);
    },
    abortMerge() {
      try {
        merged(["merge", "--abort"]);
      } catch {}
    },
    /** Files main changed since its merge-base with the head. */
    mainChanges: (mainSha, headSha) =>
      diffNames(`${main(["merge-base", mainSha, headSha])}..${mainSha}`),
    /** Files the head changed since its merge-base with main. */
    prChanges: (mainSha, headSha) => diffNames(`${mainSha}...${headSha}`),
    /** Commits any change under dir and returns the worktree's HEAD. */
    commitDir(dir, message) {
      merged(["add", "-A", dir]);
      try {
        merged(["diff", "--cached", "--quiet"]);
      } catch {
        merged(["commit", "-m", message]);
      }
      return merged(["rev-parse", "HEAD"]);
    },
  };
}
