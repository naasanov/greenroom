import type { StagingChangelogData } from "@greenroom/shared";
import {
  buildChangelog,
  emptyRawRepoData,
  type RawRepoData,
} from "./github-repo.mapping.js";
import type { GithubRepoReader } from "./github-repo.reader.js";

/** In-memory repo data that tests replace wholesale. */
export class FakeGithubRepoReader implements GithubRepoReader {
  private data: RawRepoData = emptyRawRepoData();

  async fetchStagingChangelog(): Promise<StagingChangelogData> {
    return buildChangelog(this.data);
  }

  // ---- test controls ----

  setData(data: Partial<RawRepoData>): void {
    this.data = { ...emptyRawRepoData(), ...data };
  }

  reset(): void {
    this.data = emptyRawRepoData();
  }
}
