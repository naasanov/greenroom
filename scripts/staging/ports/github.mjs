// GitHub port: every read and write the driver makes against one repo.
import * as client from "../github.mjs";
import {
  fetchOpenPrs,
  fetchStagingStatus,
  fetchStatuses,
} from "../staged-set.mjs";
import { postStatus } from "../status.mjs";

const CLOSING_ISSUES = `
  query ($owner: String!, $name: String!, $n: Int!) {
    repository(owner: $owner, name: $name) {
      pullRequest(number: $n) {
        closingIssuesReferences(first: 20) {
          nodes {
            number
          }
        }
      }
    }
  }
`;

export function createGithub(
  repo,
  { rest = client.rest, graphql = client.graphql } = {},
) {
  return {
    openPrs: () => fetchOpenPrs(repo),
    statuses: (prs) => fetchStatuses(repo, prs),
    stagingStatus: (sha) => fetchStagingStatus(repo, sha),
    postStatus: (sha, state, description) =>
      postStatus(repo, sha, state, description),
    mainHead: async () =>
      (await rest("GET", `/repos/${repo}/commits/main`)).sha,
    prHead: async (n) =>
      (await rest("GET", `/repos/${repo}/pulls/${n}`)).head.sha,
    /** Filenames of a PR, up to 1000. */
    async prFiles(n) {
      const files = [];
      for (let page = 1; page <= 10; page++) {
        const batch = await rest(
          "GET",
          `/repos/${repo}/pulls/${n}/files?per_page=100&page=${page}`,
        );
        files.push(...batch.map((f) => f.filename));
        if (batch.length < 100) break;
      }
      return files;
    },
    async closingIssues(n) {
      const [owner, name] = repo.split("/");
      const data = await graphql(CLOSING_ISSUES, { owner, name, n });
      return data.repository.pullRequest.closingIssuesReferences.nodes.map(
        (i) => i.number,
      );
    },
    addLabel: (issue, label) =>
      rest("POST", `/repos/${repo}/issues/${issue}/labels`, {
        labels: [label],
      }),
    comments: (issue) =>
      rest("GET", `/repos/${repo}/issues/${issue}/comments?per_page=100`),
    comment: (issue, body) =>
      rest("POST", `/repos/${repo}/issues/${issue}/comments`, { body }),
  };
}
