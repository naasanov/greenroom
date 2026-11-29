// Decides whether a workflow event can change the staged set. CLI writes relevant=true|false.
import { appendFileSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { graphql } from "./github.mjs";

export const STAGING_LABEL = "factory:in-staging";

/** closingIssueLabels: label names across the PR's closing issues. */
export function isRelevant(
  eventName,
  payload,
  { closingIssueLabels = [] } = {},
) {
  switch (eventName) {
    case "push":
    case "workflow_dispatch":
      return true;
    case "issues":
      return payload.label?.name === STAGING_LABEL;
    case "pull_request_target": {
      const pr = payload.pull_request;
      if (!pr || pr.head?.repo?.full_name !== payload.repository?.full_name) {
        return false;
      }
      if (pr.base?.ref !== "main" && !payload.changes?.base) return false;
      if (payload.action === "edited" && !payload.changes?.base) return false;
      return closingIssueLabels.includes(STAGING_LABEL);
    }
    default:
      return false;
  }
}

const QUERY = `query($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      closingIssuesReferences(first: 20) {
        nodes { labels(first: 30) { nodes { name } } }
      }
    }
  }
}`;

async function fetchClosingIssueLabels(payload) {
  const [owner, name] = payload.repository.full_name.split("/");
  const data = await graphql(QUERY, {
    owner,
    name,
    number: payload.pull_request.number,
  });
  return data.repository.pullRequest.closingIssuesReferences.nodes.flatMap(
    (i) => i.labels.nodes.map((l) => l.name),
  );
}

async function main() {
  const eventName = process.env.GITHUB_EVENT_NAME;
  const payload = JSON.parse(
    readFileSync(process.env.GITHUB_EVENT_PATH, "utf8"),
  );
  let closingIssueLabels = [];
  if (eventName === "pull_request_target") {
    closingIssueLabels = await fetchClosingIssueLabels(payload);
  }
  const relevant = isRelevant(eventName, payload, { closingIssueLabels });
  console.log(`event=${eventName} relevant=${relevant}`);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `relevant=${relevant}\n`);
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((err) => {
    console.error(err.message);
    process.exitCode = 1;
  });
}
