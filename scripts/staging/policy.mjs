// Pure policy of the staging deploy driver.

export const MIGRATIONS = "packages/db/migrations";
export const APPS = ["api", "web"];

/** A migration file conflict that journal.mjs regenerates, so keeping ours is safe. */
export function isResolvableMigrationConflict(file, existsOnMain) {
  if (!file.startsWith(`${MIGRATIONS}/`)) return false;
  const rel = file.slice(MIGRATIONS.length + 1);
  if (rel === "meta/_journal.json") return true;
  if (/^meta\/[^/]+_snapshot\.json$/.test(rel)) return true;
  return rel.endsWith(".sql") && !rel.includes("/") && !existsOnMain(file);
}

/** sources: [{ label, files }] in merge order (main first). Returns the first overlapping source. */
export function attributeConflict(conflicted, sources) {
  for (const s of sources) {
    const files = conflicted.filter((f) => s.files.includes(f));
    if (files.length > 0) return { label: s.label, files };
  }
  return null;
}

/** Extracts the input hash from an ImageRef tag like registry/app:h-abc123, else null. */
export function hashFromImageRef(ref) {
  const tag = String(ref ?? "").slice(String(ref ?? "").lastIndexOf(":") + 1);
  const m = /^h-([0-9a-f]+)$/.exec(tag);
  return m ? m[1] : null;
}

/** Newest complete release of `flyctl releases --image --json` output. */
export function currentRelease(releases) {
  const complete = (Array.isArray(releases) ? releases : [])
    .filter((r) => r.Status === "complete")
    .sort((a, b) => (b.Version ?? 0) - (a.Version ?? 0));
  const ref = complete[0]?.ImageRef ?? null;
  return { imageRef: ref, hash: ref ? hashFromImageRef(ref) : null };
}

export const formatStagedPrs = (prs) =>
  prs.map((p) => `${p.number}:${p.headRefOid}`).join(",");

export const needsDeploy = (hash, current) => hash === null || hash !== current;

/** First failed attempt with newly staged PRs in the set retries without them. */
export function decideFailure({ attempt, changedMerged, kind }) {
  if (attempt === 1 && changedMerged.length > 0) {
    return { action: "retry", drop: changedMerged, reason: `failed: ${kind}` };
  }
  return { action: "fail", reason: `failed: ${kind}` };
}

/** Only heads with no staging status yet get a "deploying" mark. */
export const needsPending = (status) => !status;

/** Heads that were never live: no status or a pending one at run start. */
export function neverLivePrs(included, statuses) {
  return new Set(
    included
      .filter((p) => {
        const st = statuses.get(p.headRefOid);
        return !st || st.state === "pending";
      })
      .map((p) => p.number),
  );
}

/** PRs a failed attempt drops: unfinished heads, or PRs absent from the previous deployed set. */
export function changedPrs(included, statuses, previous) {
  const prev = new Set(previous ?? []);
  return new Set(
    included
      .filter((p) => {
        const st = statuses.get(p.headRefOid);
        return (
          !st ||
          st.state === "pending" ||
          st.state === "error" ||
          !prev.has(p.number)
        );
      })
      .map((p) => p.number),
  );
}

/** previous/merged/staged are PR number collections. gone PRs own orphans; dropped ones are still staged. */
export function orphanCandidates({ previous, merged, staged }) {
  const mergedSet = new Set(merged);
  const stagedSet = new Set(staged);
  const left = [...new Set(previous)].filter((n) => !mergedSet.has(n));
  return {
    gone: left.filter((n) => !stagedSet.has(n)),
    dropped: left.filter((n) => stagedSet.has(n)),
  };
}

/** Adds the applied-migration note to a failure description when it fits. */
export function appendMigrationNote(description, tag) {
  const note = ` (migration ${tag} stays applied)`;
  return description.length + note.length <= 140
    ? description + note
    : description;
}

const PROD_UNREACHABLE =
  /unauthori[sz]ed|not authori[sz]ed|forbidden|permission|could not find|not found|no access/i;

/** Classifies `flyctl status` on a prod app: reachable, unreachable (denied) or unknown. */
export function classifyProdProbe({ ok, output }) {
  if (ok) return { kind: "reachable", line: null };
  const line = String(output ?? "")
    .split("\n")
    .find((l) => PROD_UNREACHABLE.test(l));
  return line
    ? { kind: "unreachable", line: line.trim().slice(0, 200) }
    : { kind: "unknown", line: null };
}

/** First line of an error message, truncated, never a full command line. */
export function errLine(err) {
  const first = String(err?.message ?? err).split("\n")[0];
  const text = /^Command failed:/.test(first)
    ? `command failed${err?.status != null ? ` (exit ${err.status})` : ""}`
    : first;
  return text.slice(0, 300);
}

/** entries: [{ sha, status }]. Heads whose pending staging status belongs to this run. */
export const cancelledTargets = (entries, url) =>
  entries
    .filter(
      (e) =>
        e.status?.state === "pending" &&
        url !== undefined &&
        e.status.target_url === url,
    )
    .map((e) => e.sha);

export const orphanMarker = (tag) => `<!-- staging-orphan-migration:${tag} -->`;

export const orphanComment = (tag, n) =>
  `${orphanMarker(tag)}\nMigration \`${tag}\` from #${n} was applied to the staging database, but #${n} is no longer staged. The staging database must be fixed by hand (the migration is not part of the deployed code).`;
