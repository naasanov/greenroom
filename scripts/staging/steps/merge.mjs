// Merge step: main plus each PR head, in order, skipping the ones that do not merge.
import {
  attributeConflict,
  errLine,
  isResolvableMigrationConflict,
} from "../policy.mjs";
import { conflictReason, descriptions, truncate } from "../status.mjs";

/** Returns { merged: pr[], skipped: { pr, reason }[] }. */
export function buildMergedTree(r, candidates) {
  r.git.resetTree(r.mainSha);
  const merged = [];
  const skipped = [];
  const sources = [
    {
      label: "main",
      compute: (pr) => r.git.mainChanges(r.mainSha, pr.headRefOid),
    },
  ];
  for (const pr of candidates) {
    const result = mergeOne(r, pr, sources);
    if (result.ok) {
      merged.push(pr);
      sources.push({
        label: `#${pr.number}`,
        compute: () => r.git.prChanges(r.mainSha, pr.headRefOid),
      });
    } else {
      skipped.push({ pr, reason: result.reason });
    }
  }
  return { merged, skipped };
}

function mergeOne(r, pr, sources) {
  try {
    r.git.fetchHead(pr);
  } catch (err) {
    return {
      ok: false,
      reason: truncate(`skipped: could not fetch head (${errLine(err)})`),
    };
  }
  try {
    r.git.merge(pr);
    return { ok: true };
  } catch {
    const files = r.git.conflicts();
    const existsOnMain = (f) => r.git.existsAt(r.mainSha, f);
    if (
      files.length > 0 &&
      files.every((f) => isResolvableMigrationConflict(f, existsOnMain))
    ) {
      for (const f of files) {
        if (r.git.inOurs(f)) r.git.keepOurs(f);
        else r.git.removeFile(f);
      }
      r.git.commitMerge();
      return { ok: true };
    }
    r.git.abortMerge();
    const evaluated = sources.map((s) => ({
      label: s.label,
      files: s.compute(pr),
    }));
    const hit = attributeConflict(files, evaluated);
    const reason = hit
      ? conflictReason(hit.label, hit.files)
      : `conflicts with an earlier change in ${files.join(", ") || "unknown files"}`;
    return { ok: false, reason: descriptions.skipped(reason) };
  }
}
