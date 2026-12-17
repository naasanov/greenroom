// The staging merge rule: main, then each head in order; heads that do not merge are skipped.
import { attributeConflict, isResolvableMigrationConflict } from "./policy.mjs";

const labelOf = (pr) => pr.label ?? `#${pr.number}`;

/**
 * Merges candidates into main's tree through `git` (the git port) and returns
 * { merged, skipped, resolved }. A candidate with `local: true` is already in the object database
 * and is not fetched. Conflicts only in regenerated migration files are resolved and the head
 * counts as merged. Other conflicts abort the merge and skip the head. skipped entries carry
 * `fetchError`, or `files` (the conflicted files) and `hit` ({ label, files } of the first
 * source that changed them, else null). resolved entries carry `files` and `attribute()`.
 */
export function mergeStaged(git, mainSha, candidates) {
  git.resetTree(mainSha);
  const merged = [];
  const skipped = [];
  const resolved = [];
  const sources = [
    {
      label: "main",
      compute: (pr) => git.mainChanges(mainSha, pr.headRefOid),
    },
  ];
  const existsOnMain = (f) => git.existsAt(mainSha, f);
  for (const pr of candidates) {
    const attribute = (files) =>
      attributeConflict(
        files,
        sources.map((s) => ({ label: s.label, files: s.compute(pr) })),
      );
    if (!pr.local) {
      try {
        git.fetchHead(pr);
      } catch (fetchError) {
        skipped.push({ pr, fetchError });
        continue;
      }
    }
    try {
      git.merge(pr);
    } catch {
      const files = git.conflicts();
      if (
        files.length > 0 &&
        files.every((f) => isResolvableMigrationConflict(f, existsOnMain))
      ) {
        for (const f of files) {
          if (git.inOurs(f)) git.keepOurs(f);
          else git.removeFile(f);
        }
        git.commitMerge();
        resolved.push({ pr, files, attribute: () => attribute(files) });
      } else {
        git.abortMerge();
        skipped.push({ pr, files, hit: attribute(files) });
        continue;
      }
    }
    merged.push(pr);
    sources.push({
      label: labelOf(pr),
      compute: () => git.prChanges(mainSha, pr.headRefOid),
    });
  }
  return { merged, skipped, resolved };
}
