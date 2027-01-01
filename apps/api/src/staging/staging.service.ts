import {
  BadGatewayException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  STAGING_ERROR_CODES,
  type StagingChangelogData,
} from "@greenroom/shared";
import { GithubNotConfiguredError } from "../integrations/github/github.adapter.js";
import {
  GITHUB_REPO_READER,
  type GithubRepoReader,
} from "../integrations/github/github-repo.reader.js";
import { TtlCache } from "./staging.cache.js";

/** Serves the staging changelog from GitHub with a short shared cache. */
@Injectable()
export class StagingService {
  private readonly log = new Logger(StagingService.name);
  private readonly cache: TtlCache<StagingChangelogData>;

  constructor(@Inject(GITHUB_REPO_READER) reader: GithubRepoReader) {
    this.cache = new TtlCache(() => reader.fetchStagingChangelog());
  }

  clearCache(): void {
    this.cache.clear();
  }

  changelog(): Promise<StagingChangelogData> {
    return this.read(() => this.cache.get());
  }

  /** A read past the cache, for decisions on a PR head; it also refreshes the cache. */
  freshChangelog(): Promise<StagingChangelogData> {
    return this.read(() => this.cache.reload());
  }

  private async read(
    from: () => Promise<StagingChangelogData>,
  ): Promise<StagingChangelogData> {
    try {
      return await from();
    } catch (e) {
      if (e instanceof GithubNotConfiguredError) {
        throw new ServiceUnavailableException({
          code: STAGING_ERROR_CODES.notConfigured,
          message: "Staging changelog is not configured",
        });
      }
      this.log.error(e instanceof Error ? e.message : "Changelog fetch failed");
      throw new BadGatewayException("Could not load the changelog");
    }
  }
}
