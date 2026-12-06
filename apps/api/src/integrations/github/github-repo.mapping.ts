import { STAGING_LABEL } from "@greenroom/shared";
import { createHash } from "node:crypto";
import { parseStagingLink, type StagingChangelogData } from "@greenroom/shared";

export const IN_STAGING_LABEL = STAGING_LABEL;
export const ON_MAIN_CAP = 30;

export interface RawCommit {
  sha: string;
  summary: string;
  authoredAt: string;
  parentCount: number;
}

export interface RawPr {
  number: number;
  title: string;
  url: string;
  headSha: string;
  isCrossRepository: boolean;
  /** State of the `staging` commit status on the head commit, if any. */
  stagingState: string | null;
  issues: {
    number: number;
    title: string;
    url: string;
    labels: string[];
    /** Issue body markdown; only the marked staging link section is read. */
    body?: string | null;
    /** Preset link path, used when no body is given (tests). */
    openPath?: string | null;
  }[];
  commits: RawCommit[];
}

export interface RawMainCommit extends RawCommit {
  stagingState: string | null;
}

/** Everything read from GitHub; lists are newest first except where noted. */
export interface RawRepoData {
  /** Open PRs that target main. */
  prs: RawPr[];
  /** Recent commits on main, newest first. */
  mainHistory: RawMainCommit[];
  /** Commits between the last prod deploy and main, newest first. */
  onMain: RawCommit[];
}

export const emptyRawRepoData = (): RawRepoData => ({
  prs: [],
  mainHistory: [],
  onMain: [],
});

const byNewest = (a: { authoredAt: string }, b: { authoredAt: string }) =>
  Date.parse(b.authoredAt) - Date.parse(a.authoredAt);

const toCommit = ({ sha, summary, authoredAt }: RawCommit) => ({
  sha,
  summary,
  authoredAt,
});

/** Short stable id of the live set, so clients can tell when it changed. */
export function computeLiveKey(
  prs: { number: number; headSha: string }[],
  liveMainSha: string | null,
): string {
  const entries = prs
    .map((p) => `#${p.number}@${p.headSha}`)
    .sort()
    .concat(`main@${liveMainSha ?? ""}`);
  return createHash("sha256")
    .update(entries.join("\n"))
    .digest("hex")
    .slice(0, 16);
}

/** Turns raw GitHub data into the changelog, listing only what is live on staging. */
export function buildChangelog(
  raw: RawRepoData,
  now: Date = new Date(),
): StagingChangelogData {
  const candidates = raw.prs.filter(
    (p) =>
      !p.isCrossRepository &&
      p.issues.some((i) => i.labels.includes(IN_STAGING_LABEL)),
  );
  const staged = candidates.filter((p) => p.stagingState === "success");
  const isSettling = (state: string | null) =>
    state === null || state === "pending";
  // A new head has no status until its deploy starts, so missing counts as deploying.
  const deploying =
    candidates.some((p) => isSettling(p.stagingState)) ||
    (raw.mainHistory.length > 0 && isSettling(raw.mainHistory[0].stagingState));
  const groups = staged
    .map((p) => ({
      pr: { number: p.number, title: p.title, url: p.url, headSha: p.headSha },
      issues: p.issues.map(({ number, title, url, body, openPath }) => ({
        number,
        title,
        url,
        openPath: body != null ? parseStagingLink(body) : (openPath ?? null),
      })),
      commits: p.commits
        .filter((c) => c.parentCount === 1)
        .sort(byNewest)
        .map(toCommit),
    }))
    .sort((a, b) => {
      const newest = (g: { commits: { authoredAt: string }[] }) =>
        g.commits.length ? Date.parse(g.commits[0].authoredAt) : 0;
      return newest(b) - newest(a);
    });
  const liveMainSha =
    raw.mainHistory.find((c) => c.stagingState === "success")?.sha ?? null;
  return {
    liveKey: computeLiveKey(
      groups.map((g) => g.pr),
      liveMainSha,
    ),
    deploying,
    liveMainSha,
    groups,
    onMain: raw.onMain
      .filter((c) => c.parentCount === 1)
      .sort(byNewest)
      .slice(0, ON_MAIN_CAP)
      .map(toCommit),
    fetchedAt: now.toISOString(),
  };
}
