import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";
import {
  FEEDBACK_ERROR_CODES,
  STAGING_CHECKLIST_MARKER,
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
import { IN_STAGING_LABEL } from "../integrations/github/github-repo.mapping.js";
import {
  checklistStatus,
  parseChecklistComment,
  parseStagingFeedbackComment,
  pipelineLogin,
  statusFromReactions,
} from "./feedback-status.js";

/** Longer than the web poll interval, so one viewer's polls hit the cache. */
export const NOTES_CACHE_MS = 6_000;
/** Most reaction reads per refresh, across all staged issues. */
export const MAX_REACTION_CALLS = 50;

// The live service's cache, so the test controls can drop it after seeding a reaction.
let active: TtlCache<TicketNotes> | null = null;

export function clearFeedbackNotesCache(): void {
  active?.clear();
}

/** Feedback notes on the staged issues with their status, read from GitHub reactions. */
@Injectable()
export class FeedbackStatusService {
  private readonly log = new Logger(FeedbackStatusService.name);
  private readonly cache = new TtlCache<TicketNotes>(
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

  // Only the app's own notes and the pipeline's checklist items count: anyone can comment on the public repo.
  private async load(): Promise<TicketNotes> {
    const app = await this.github.appLogin();
    const me = app.toLowerCase();
    const own = (c: { author: string }) => c.author.toLowerCase() === me;
    const { groups } = await this.staging.changelog();
    const issues = new Set(
      groups.flatMap((g) => g.issues.map((i) => i.number)),
    );
    const login = pipelineLogin();
    let budget = MAX_REACTION_CALLS;
    const pipeline = login?.toLowerCase() ?? null;
    const byPipeline = (c: { author: string }) =>
      pipeline !== null && c.author.toLowerCase() === pipeline;
    const notes: TicketNotes["notes"] = [];
    const checklist: TicketNotes["checklist"] = [];
    for (const issue of issues) {
      try {
        const comments = await this.github.listIssueComments(
          issue,
          (c) =>
            ((own(c) && c.body.startsWith(STAGING_FEEDBACK_MARKER)) ||
              (byPipeline(c) && c.body.startsWith(STAGING_CHECKLIST_MARKER))) &&
            budget-- > 0,
        );
        for (const c of comments) {
          if (own(c)) {
            const parsed = parseStagingFeedbackComment(c.body);
            const status = statusFromReactions(c.reactions, login);
            if (parsed) notes.push({ id: c.id, issue, ...parsed, status });
          }
          if (byPipeline(c)) {
            const text = parseChecklistComment(c.body);
            const status = checklistStatus(c.reactions, login, app);
            if (text !== null)
              checklist.push({ id: c.id, issue, text, status });
          }
        }
      } catch (e) {
        this.log.warn(`Issue ${issue} comments: ${String(e)}`);
      }
    }
    return { notes, checklist };
  }

  private assertOwner(user: User): void {
    if (!isTicketFeedbackOwner(user.id)) {
      throw new ForbiddenException({
        code: FEEDBACK_ERROR_CODES.ticketNotAllowed,
        message: "Ticket feedback is not available",
      });
    }
  }

  /** Maps GitHub failures to the endpoint's 503 and 502 answers. */
  private fail(e: unknown, what: string): never {
    if (e instanceof HttpException) throw e;
    if (e instanceof GithubNotConfiguredError) {
      throw new ServiceUnavailableException({
        code: FEEDBACK_ERROR_CODES.notConfigured,
        message: "Feedback is not configured",
      });
    }
    this.log.error(e instanceof Error ? e.message : `${what} failed`);
    throw new HttpException(`Could not ${what}`, HttpStatus.BAD_GATEWAY);
  }

  async list(user: User): Promise<TicketNotes> {
    this.assertOwner(user);
    try {
      return await this.cache.get();
    } catch (e) {
      return this.fail(e, "load feedback");
    }
  }

  /**
   * Adds the app login's `+1` to a checklist item. The comment is looked up
   * here: it must be a marked item by the pipeline login on a staged issue.
   */
  async markTested(user: User, rawId: string): Promise<{ ok: true }> {
    this.assertOwner(user);
    if (!/^[1-9]\d{0,15}$/.test(rawId)) {
      throw new BadRequestException("commentId must be a number");
    }
    const login = pipelineLogin()?.toLowerCase();
    try {
      const comment = await this.github.getIssueComment(Number(rawId));
      if (
        !comment ||
        !login ||
        comment.author.toLowerCase() !== login ||
        parseChecklistComment(comment.body) === null
      ) {
        throw new NotFoundException("Not a checklist item");
      }
      const issue = await this.github.getIssue(comment.issue);
      if (
        !issue ||
        issue.isPullRequest ||
        !issue.labels.includes(IN_STAGING_LABEL)
      ) {
        throw new ConflictException({
          code: FEEDBACK_ERROR_CODES.ticketNotStaged,
          message: "The ticket is not in staging",
        });
      }
      await this.github.addCommentReaction(comment.id, "+1");
      this.cache.clear();
      return { ok: true };
    } catch (e) {
      return this.fail(e, "mark the item tested");
    }
  }
}
