// Selects which open PRs are staged and fetches them from GitHub.
import { STAGING_LABEL } from "../../packages/shared/src/staging-wire.js";
import { graphql, rest } from "./github.mjs";
import { CONTEXT, isStickyFailure } from "./status.mjs";

const hasStagingLabel = (issue) =>
  (issue.labels?.nodes ?? issue.labels ?? []).some(
    (l) => (l.name ?? l) === STAGING_LABEL,
  );

/** True when the PR targets main, comes from this repo and closes an in-staging issue. */
export function isCandidate(pr, repo) {
  return (
    pr.baseRefName === "main" &&
    pr.isCrossRepository === false &&
    pr.headRepository?.nameWithOwner === repo &&
    (pr.closingIssues ?? []).some(hasStagingLabel)
  );
}

/**
 * statuses maps head SHA to its `staging` status ({ state, description }) or undefined.
 * Returns PRs sorted by number, with excluded ones carrying a reason.
 */
export function selectStaged(prs, statuses, repo) {
  const included = [];
  const excluded = [];
  for (const pr of [...prs].sort((a, b) => a.number - b.number)) {
    if (!isCandidate(pr, repo)) continue;
    const status = statuses.get?.(pr.headRefOid) ?? statuses[pr.headRefOid];
    if (isStickyFailure(status)) {
      excluded.push({ pr, reason: status.description });
    } else {
      included.push(pr);
    }
  }
  return { included, excluded };
}

const QUERY = `query($owner: String!, $name: String!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, baseRefName: "main", first: 50, after: $after) {
      pageInfo { hasNextPage endCursor }
      nodes {
        number headRefName headRefOid isCrossRepository title
        headRepository { nameWithOwner }
        closingIssuesReferences(first: 20) {
          nodes { number labels(first: 30) { nodes { name } } }
        }
      }
    }
  }
}`;

export async function fetchOpenPrs(repo) {
  const [owner, name] = repo.split("/");
  const prs = [];
  let after = null;
  for (;;) {
    const data = await graphql(QUERY, { owner, name, after });
    const page = data.repository.pullRequests;
    for (const n of page.nodes) {
      prs.push({
        number: n.number,
        headRefName: n.headRefName,
        headRefOid: n.headRefOid,
        isCrossRepository: n.isCrossRepository,
        headRepository: n.headRepository,
        title: n.title,
        baseRefName: "main",
        closingIssues: n.closingIssuesReferences.nodes.map((i) => ({
          number: i.number,
          labels: i.labels.nodes,
        })),
      });
    }
    if (!page.pageInfo.hasNextPage) return prs;
    after = page.pageInfo.endCursor;
  }
}

/** Reads the latest `staging` status of a commit, or undefined. */
export async function fetchStagingStatus(repo, sha) {
  const data = await rest("GET", `/repos/${repo}/commits/${sha}/status`);
  return (data.statuses ?? []).find((s) => s.context === CONTEXT);
}

export async function fetchStatuses(repo, prs) {
  const map = new Map();
  await Promise.all(
    prs.map(async (pr) =>
      map.set(pr.headRefOid, await fetchStagingStatus(repo, pr.headRefOid)),
    ),
  );
  return map;
}
