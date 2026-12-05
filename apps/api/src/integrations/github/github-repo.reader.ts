import type { StagingChangelogData } from "@greenroom/shared";

export const GITHUB_REPO_READER = Symbol("GITHUB_REPO_READER");

/** Read-only view of the repo used to build the staging changelog. */
export interface GithubRepoReader {
  fetchStagingChangelog(): Promise<StagingChangelogData>;
}
