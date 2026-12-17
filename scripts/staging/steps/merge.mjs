// Merge step: main plus each PR head, in order, skipping the ones that do not merge.
import { errLine } from "../policy.mjs";
import { mergeStaged } from "../merge-rule.mjs";
import { conflictReason, descriptions, truncate } from "../status.mjs";

/** Returns { merged: pr[], skipped: { pr, reason }[] }. */
export function buildMergedTree(r, candidates) {
  const { merged, skipped } = mergeStaged(r.git, r.mainSha, candidates);
  return {
    merged,
    skipped: skipped.map((s) => ({ pr: s.pr, reason: skipReason(s) })),
  };
}

function skipReason({ fetchError, files, hit }) {
  if (fetchError) {
    return truncate(`skipped: could not fetch head (${errLine(fetchError)})`);
  }
  const reason = hit
    ? conflictReason(hit.label, hit.files)
    : `conflicts with an earlier change in ${files.join(", ") || "unknown files"}`;
  return descriptions.skipped(reason);
}
