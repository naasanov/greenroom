// Report step: commit statuses, orphan migration flags and the run summary.
import { appendFileSync } from "node:fs";
import {
  appendMigrationNote,
  errLine,
  MIGRATIONS,
  needsPending,
  orphanCandidates,
  orphanComment,
  orphanMarker,
} from "../policy.mjs";
import { descriptions } from "../status.mjs";

const ABORTED = "run aborted, see the run log";

// No-op in a dry run; skipped when the PR head moved. Never throws for a failed post.
export async function setPrStatus(r, pr, state, description) {
  if (r.opts.dryRun) return;
  try {
    if ((await r.github.prHead(pr.number)) !== pr.headRefOid) {
      r.log(`#${pr.number} head moved; not posting status`);
      return;
    }
    const tag = r.appliedTags.get(pr.number);
    const text =
      state === "failure" && tag
        ? appendMigrationNote(description, tag)
        : description;
    await r.github.postStatus(pr.headRefOid, state, text);
  } catch (err) {
    r.log(`warning: status for #${pr.number} failed: ${errLine(err)}`);
  }
}

// A main SHA that is already live keeps its success: the rollback restored it.
async function setMainStatus(r, state, description) {
  if (r.opts.dryRun) return;
  if (state !== "success" && state !== "pending" && r.mainWasLive) {
    r.log(`main stays live; not posting ${state}: ${description}`);
    return;
  }
  try {
    await r.github.postStatus(r.mainSha, state, description);
  } catch (err) {
    r.log(`warning: main status failed: ${errLine(err)}`);
  }
}

/** Marks new heads and main as deploying, and records whether main is already live. */
export async function markDeploying(r, included, statuses) {
  for (const pr of included) {
    if (needsPending(statuses.get(pr.headRefOid))) {
      r.pendingPrs.push(pr);
      await setPrStatus(r, pr, "pending", descriptions.deploying());
    }
  }
  let mainStatus;
  try {
    mainStatus = await r.github.stagingStatus(r.mainSha);
  } catch {}
  r.mainWasLive = mainStatus?.state === "success";
  if (needsPending(mainStatus))
    await setMainStatus(r, "pending", descriptions.deploying());
}

/** dropped: { pr, reason }[] from retried attempts; result: the last attempt's. */
export async function reportSuccess(r, dropped, result) {
  for (const d of dropped) await setPrStatus(r, d.pr, "failure", d.reason);
  for (const p of result.merged)
    await setPrStatus(r, p, "success", descriptions.live());
  for (const x of result.skipped)
    await setPrStatus(r, x.pr, "failure", x.reason);
  await setMainStatus(r, "success", descriptions.live());
  writeSummary(r);
}

/** Terminal failure: merged heads that were live before keep their status. */
export async function reportFailure(r, dropped, result, neverLive, reason) {
  for (const d of dropped) await setPrStatus(r, d.pr, "failure", d.reason);
  for (const p of result.merged) {
    if (neverLive.has(p.number)) await setPrStatus(r, p, "failure", reason);
  }
  await setMainStatus(r, "failure", reason);
  for (const x of result.skipped)
    await setPrStatus(r, x.pr, "failure", x.reason);
  writeSummary(r);
}

/** Errors every head this run marked pending, and main unless it is known live. */
export async function reportAbort(r, err) {
  r.error(`staging run aborted: ${errLine(err)}`);
  r.summary.notes.push(`aborted: ${errLine(err)}`);
  writeSummary(r);
  for (const pr of r.pendingPrs) await setPrStatus(r, pr, "error", ABORTED);
  if (r.mainSha) await setMainStatus(r, "error", ABORTED);
}

// Only PRs that left the staged set own orphans; dropped but still staged PRs get a note.
export async function handleOrphans(r, orphans, state, merged) {
  const previous = [...(state.stagedPrs ?? []), ...r.everMerged];
  const { gone, dropped } = orphanCandidates({
    previous,
    merged: merged.map((p) => p.number),
    staged: r.stagedNow,
  });
  for (const o of orphans) {
    if (!o.tag) {
      r.log(
        `warning: applied migration ${o.hash.slice(0, 12)} has no known tag`,
      );
      r.summary.orphans.push(`${o.hash.slice(0, 12)} (no tag)`);
      continue;
    }
    const owns = async (n) => {
      try {
        return (await r.github.prFiles(n)).includes(
          `${MIGRATIONS}/${o.tag}.sql`,
        );
      } catch (err) {
        r.log(`warning: could not read files of #${n}: ${errLine(err)}`);
        return false;
      }
    };
    const owners = [];
    for (const n of gone) if (await owns(n)) owners.push(n);
    for (const n of dropped) {
      if (!(await owns(n))) continue;
      r.appliedTags.set(n, o.tag);
      r.summary.notes.push(
        `migration ${o.tag} from #${n} stays applied while #${n} is not in the staged build`,
      );
    }
    if (owners.length === 0) {
      if (!dropped.some((n) => r.appliedTags.get(n) === o.tag)) {
        r.log(`warning: orphan migration ${o.tag} has no attributable PR`);
        r.summary.orphans.push(`${o.tag} (no attributable PR)`);
      }
      continue;
    }
    for (const n of owners) {
      r.summary.orphans.push(`${o.tag} from #${n}`);
      if (r.opts.dryRun) continue;
      try {
        await flagOrphan(r, o.tag, n);
      } catch (err) {
        r.log(
          `warning: flagging orphan ${o.tag} for #${n} failed: ${errLine(err)}`,
        );
      }
    }
  }
}

async function flagOrphan(r, tag, n) {
  for (const issue of await r.github.closingIssues(n)) {
    await r.github.addLabel(issue, "factory:needs-human");
    const comments = await r.github.comments(issue);
    if (comments.some((c) => String(c.body).includes(orphanMarker(tag))))
      continue;
    await r.github.comment(issue, orphanComment(tag, n));
  }
}

export function writeSummary(r) {
  const s = r.summary;
  const list = (a) => (a.length ? a.map((x) => `- ${x}`).join("\n") : "- none");
  const md = `## Staging deploy\n\nBuild: \`${r.buildSha ?? "n/a"}\` on main \`${r.mainSha}\`\n\n### Merged PRs\n${list(s.merged)}\n\n### Skipped\n${list(s.skipped)}\n\n### Rejected\n${list(s.rejected)}\n\n### Journal bumps\n${list(s.bumps)}\n\n### Apps deployed\n${list(s.deployed)}\n\n### Apps unchanged\n${list(s.notDeployed)}\n\n### Orphan migrations\n${list(s.orphans)}\n\n### Notes\n${list(s.notes)}\n`;
  if (r.env.GITHUB_STEP_SUMMARY) appendFileSync(r.env.GITHUB_STEP_SUMMARY, md);
}
