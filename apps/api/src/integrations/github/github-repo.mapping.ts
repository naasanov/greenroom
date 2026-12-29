import { STAGING_LABEL } from "@greenroom/shared";
import { createHash } from "node:crypto";
import { parseStagingLink, type StagingChangelogData } from "@greenroom/shared";
import { clock } from "../../clock/clock.js";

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
  /** Description of that status, e.g. why the head is not on staging. */
  stagingDescription?: string | null;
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

// A new head has no status until its deploy starts, so missing counts as settling.
const isSettling = (state: string | null) =>
  state === null || state === "pending";

const SLUG_LABEL_PREFIX = "slug:";
const SLUG_PATTERN = /^[a-z0-9][a-z0-9._-]*$/i;
const SLUG_MAX_LENGTH = 60;

// Several slug labels resolve to the first in sorted order; invalid values are null.
const slugFromLabels = (labels: string[]): string | null => {
  const first = labels
    .filter((l) => l.toLowerCase().startsWith(SLUG_LABEL_PREFIX))
    .map((l) => l.slice(SLUG_LABEL_PREFIX.length).trim())
    .filter((v) => v !== "")
    .sort()[0];
  return first && first.length <= SLUG_MAX_LENGTH && SLUG_PATTERN.test(first)
    ? first
    : null;
};

type Group = StagingChangelogData["groups"][number];

const groupStatus = (state: string | null): Group["status"] =>
  state === "success" ? "live" : isSettling(state) ? "updating" : "off";

/**
 * Turns raw GitHub data into the changelog. Every staged PR is listed with its
 * status; `liveKey` covers only what is live on staging.
 */
export function buildChangelog(
  raw: RawRepoData,
  now: Date = clock.date(),
): StagingChangelogData {
  const candidates = raw.prs.filter(
    (p) =>
      !p.isCrossRepository &&
      p.issues.some((i) => i.labels.includes(IN_STAGING_LABEL)),
  );
  const deploying =
    candidates.some((p) => isSettling(p.stagingState)) ||
    (raw.mainHistory.length > 0 && isSettling(raw.mainHistory[0].stagingState));
  const groups: Group[] = candidates
    .map((p) => ({
      pr: { number: p.number, title: p.title, url: p.url, headSha: p.headSha },
      status: groupStatus(p.stagingState),
      statusReason:
        groupStatus(p.stagingState) === "off"
          ? (p.stagingDescription ?? null)
          : null,
      issues: p.issues.map(
        ({ number, title, url, labels, body, openPath }) => ({
          number,
          title,
          url,
          slug: slugFromLabels(labels),
          openPath: body != null ? parseStagingLink(body) : (openPath ?? null),
        }),
      ),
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
      groups.filter((g) => g.status === "live").map((g) => g.pr),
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
