// Commit status descriptions and the staging status POST.
import { rest } from "./github.mjs";

export const CONTEXT = "staging";
const MAX_DESCRIPTION = 140;

export const truncate = (text) =>
  text.length <= MAX_DESCRIPTION
    ? text
    : `${text.slice(0, MAX_DESCRIPTION - 3)}...`;

export const descriptions = {
  deploying: () => "deploying",
  live: () => "live on staging",
  failed: (reason) => truncate(`failed: ${reason}`),
  skipped: (reason) => truncate(`skipped: ${reason}`),
};

export const conflictReason = (otherLabel, files) =>
  `conflicts with ${otherLabel} in ${files.join(", ")}`;

/** True when a status description marks a failure that lasts until the next push. */
export const isStickyFailure = (status) =>
  Boolean(status) &&
  (status.state === "failure" || status.state === "error") &&
  String(status.description ?? "").startsWith("failed:");

export function runUrl(env = process.env) {
  if (!env.GITHUB_RUN_ID) return undefined;
  return `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`;
}

export async function postStatus(
  repo,
  sha,
  state,
  description,
  env = process.env,
) {
  await rest("POST", `/repos/${repo}/statuses/${sha}`, {
    state,
    context: CONTEXT,
    description: truncate(description),
    target_url: runUrl(env),
  });
}
