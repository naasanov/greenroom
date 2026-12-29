import {
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  FEEDBACK_ERROR_CODES,
  STAGING_FEEDBACK_MARKER,
  type TicketNotes,
  type User,
} from "@greenroom/shared";
import {
  GITHUB,
  GithubNotConfiguredError,
  type GithubAdapter,
} from "../integrations/github/github.adapter.js";
import { TtlCache } from "../staging/staging.cache.js";
import { StagingService } from "../staging/staging.service.js";
import { isTicketFeedbackOwner } from "../staging/staging.ticket-owner.js";
import {
  parseStagingFeedbackComment,
  pipelineLogin,
  statusFromReactions,
} from "./feedback-status.js";

/** Longer than the web poll interval, so one viewer's polls hit the cache. */
export const NOTES_CACHE_MS = 6_000;
/** Most reaction reads per refresh, across all staged issues. */
export const MAX_REACTION_CALLS = 50;

type Notes = TicketNotes["notes"];

// The live service's cache, so the test controls can drop it after seeding a reaction.
let active: TtlCache<Notes> | null = null;

export function clearFeedbackNotesCache(): void {
  active?.clear();
}

/** Feedback notes on the staged issues with their status, read from GitHub reactions. */
@Injectable()
export class FeedbackStatusService {
  private readonly log = new Logger(FeedbackStatusService.name);
  private readonly cache = new TtlCache<Notes>(
    () => this.load(),
    undefined,
    NOTES_CACHE_MS,
  );

  constructor(
    @Inject(GITHUB) private readonly github: GithubAdapter,
    private readonly staging: StagingService,
  ) {
    active = this.cache;
  }

  // Only the app's own marked comments count: anyone can comment on the public repo.
  private async load(): Promise<Notes> {
    const me = (await this.github.appLogin()).toLowerCase();
    const own = (c: { author: string }) => c.author.toLowerCase() === me;
    const { groups } = await this.staging.changelog();
    const issues = new Set(
      groups.flatMap((g) => g.issues.map((i) => i.number)),
    );
    const login = pipelineLogin();
    let budget = MAX_REACTION_CALLS;
    const notes: Notes = [];
    for (const issue of issues) {
      try {
        const comments = await this.github.listIssueComments(
          issue,
          (c) =>
            own(c) &&
            c.body.startsWith(STAGING_FEEDBACK_MARKER) &&
            budget-- > 0,
        );
        for (const c of comments.filter(own)) {
          const parsed = parseStagingFeedbackComment(c.body);
          const status = statusFromReactions(c.reactions, login);
          if (parsed) notes.push({ id: c.id, issue, ...parsed, status });
        }
      } catch (e) {
        this.log.warn(`Issue ${issue} comments: ${String(e)}`);
      }
    }
    return notes;
  }

  async list(user: User): Promise<TicketNotes> {
    if (!isTicketFeedbackOwner(user.id)) {
      throw new ForbiddenException({
        code: FEEDBACK_ERROR_CODES.ticketNotAllowed,
        message: "Ticket feedback is not available",
      });
    }
    try {
      return { notes: await this.cache.get() };
    } catch (e) {
      if (e instanceof HttpException) throw e;
      if (e instanceof GithubNotConfiguredError) {
        throw new ServiceUnavailableException({
          code: FEEDBACK_ERROR_CODES.notConfigured,
          message: "Feedback is not configured",
        });
      }
      this.log.error(e instanceof Error ? e.message : "Feedback read failed");
      throw new HttpException(
        "Could not load feedback",
        HttpStatus.BAD_GATEWAY,
      );
    }
  }
}
