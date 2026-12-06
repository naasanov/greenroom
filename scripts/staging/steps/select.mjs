// Select step: which open PRs are staged right now.
import { selectStaged } from "../staged-set.mjs";

/** Sets r.stagedNow (included and excluded PRs are both still staged). */
export async function selectStagedSet(r) {
  const prs = await r.github.openPrs();
  const candidatesAll = prs.filter((p) => p.baseRefName === "main");
  const statuses = await r.github.statuses(
    candidatesAll.filter((p) => !p.isCrossRepository),
  );
  const { included, excluded } = selectStaged(prs, statuses, r.opts.repo);
  r.stagedNow = new Set(
    [...included, ...excluded.map((x) => x.pr)].map((p) => p.number),
  );
  for (const x of excluded)
    r.summary.rejected.push(`#${x.pr.number} (excluded: ${x.reason})`);
  return { included, statuses };
}
