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
  type TicketNotes,
  type User,
} from "@greenroom/shared";
import { clock } from "../clock/clock.js";
import {
  GITHUB,
  GithubNotConfiguredError,
  type GithubAdapter,
} from "../integrations/github/github.adapter.js";
import { StagingService } from "../staging/staging.service.js";
import { isTicketFeedbackOwner } from "../staging/staging.ticket-owner.js";
import {
  parseStagingFeedbackComment,
  pipelineLogin,
  statusFromReactions,
} from "./feedback-status.js";

/** Keeps polling clients from reading GitHub more than once per issue per window. */
export const NOTES_CACHE_MS = 4_000;

type Notes = TicketNotes["notes"];

// Shared by every instance so the test controls can drop it after seeding a reaction.
const cache = new Map<number, { at: number; notes: Notes }>();

export function clearFeedbackNotesCache(): void {
  cache.clear();
}

/** Feedback notes on the staged issues with their status, read from GitHub reactions. */
@Injectable()
export class FeedbackStatusService {
  private readonly log = new Logger(FeedbackStatusService.name);

  constructor(
    @Inject(GITHUB) private readonly github: GithubAdapter,
    private readonly staging: StagingService,
  ) {}

  private async notesOn(issue: number): Promise<Notes> {
    const hit = cache.get(issue);
    if (hit && clock.now() - hit.at < NOTES_CACHE_MS) return hit.notes;
    const login = pipelineLogin();
    const notes = (await this.github.listIssueComments(issue)).flatMap((c) => {
      const parsed = parseStagingFeedbackComment(c.body);
      const status = statusFromReactions(c.reactions, login);
      return parsed ? [{ id: c.id, issue, ...parsed, status }] : [];
    });
    cache.set(issue, { at: clock.now(), notes });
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
      const { groups } = await this.staging.changelog();
      const issues = new Set(
        groups.flatMap((g) => g.issues.map((i) => i.number)),
      );
      const perIssue = await Promise.all(
        [...issues].map((n) => this.notesOn(n)),
      );
      return { notes: perIssue.flat() };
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
