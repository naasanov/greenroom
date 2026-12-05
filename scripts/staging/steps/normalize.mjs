// Normalize step: merge, rebuild the migration journal, and drop PRs the journal rejects.
import { MIGRATIONS } from "../policy.mjs";
import { descriptions } from "../status.mjs";
import { buildMergedTree } from "./merge.mjs";
import { setPrStatus } from "./report.mjs";

/** Returns { merged, skipped, norm } for the first rejection-free build of the pool. */
export async function mergeAndNormalize(r, candidates, state) {
  let pool = candidates;
  let built;
  let norm;
  for (let i = 0; i <= candidates.length; i++) {
    built = buildMergedTree(r, pool);
    norm = r.tree.normalize({
      prs: built.merged.map((p) => ({ number: p.number, ref: p.headRefOid })),
      state,
      base: r.mainSha,
    });
    if (norm.rejections.length === 0) break;
    for (const rej of norm.rejections) {
      const pr = built.merged.find((p) => p.number === rej.number);
      r.summary.rejected.push(`#${rej.number}: ${rej.reason}`);
      await setPrStatus(r, pr, "failure", descriptions.failed(rej.reason));
    }
    const drop = new Set(norm.rejections.map((x) => x.number));
    pool = pool.filter((p) => !drop.has(p.number));
  }
  if (norm.rejections.length > 0)
    throw new Error("could not build a merged tree");
  return { merged: built.merged, skipped: built.skipped, norm };
}

/** Commits the rewritten journal and returns the build SHA. */
export const commitNormalized = (r) =>
  r.git.commitDir(MIGRATIONS, "Normalize migration journal");
