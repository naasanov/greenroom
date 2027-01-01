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
  buildStagingApprovalComment,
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
import { readBuild } from "../staging/staging.build.js";
import { TtlCache } from "../staging/staging.cache.js";
import { StagingService } from "../staging/staging.service.js";
import { isTicketFeedbackOwner } from "../staging/staging.ticket-owner.js";
import { IN_STAGING_LABEL } from "../integrations/github/github-repo.mapping.js";
import {
  checklistStatus,
  parseApprovalComment,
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

function positiveId(raw: string, name: string): number {
  if (!/^[1-9]\d{0,15}$/.test(raw)) {
    throw new BadRequestException(`${name} must be a number`);
  }
  return Number(raw);
}

function notStaged(message: string): ConflictException {
  return new ConflictException({
    code: FEEDBACK_ERROR_CODES.ticketNotStaged,
    message,
  });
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
  /** The last approval queued per issue, so approvals of one issue run one at a time. */
  private readonly approving = new Map<number, Promise<void>>();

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
    // Each staged issue with the current head of every PR that closes it.
    const issues = new Map<number, Set<string>>();
    for (const g of groups) {
      for (const { number } of g.issues) {
        const heads = issues.get(number) ?? new Set<string>();
        issues.set(number, heads.add(g.pr.headSha));
      }
    }
    const login = pipelineLogin();
    let budget = MAX_REACTION_CALLS;
    const pipeline = login?.toLowerCase() ?? null;
    const byPipeline = (c: { author: string }) =>
      pipeline !== null && c.author.toLowerCase() === pipeline;
    const notes: TicketNotes["notes"] = [];
    const checklist: TicketNotes["checklist"] = [];
    const approvals: TicketNotes["approvals"] = [];
    for (const [issue, heads] of issues) {
      const approved = (c: { author: string; body: string }) => {
        const sha = own(c) ? parseApprovalComment(c.body) : null;
        return sha !== null && heads.has(sha) ? sha : null;
      };
      try {
        const comments = await this.github.listIssueComments(
          issue,
          (c) =>
            ((own(c) && c.body.startsWith(STAGING_FEEDBACK_MARKER)) ||
              approved(c) !== null ||
              (byPipeline(c) && c.body.startsWith(STAGING_CHECKLIST_MARKER))) &&
            budget-- > 0,
        );
        for (const c of comments) {
          const sha = approved(c);
          if (sha !== null) {
            const status = statusFromReactions(c.reactions, login);
            approvals.push({ id: c.id, issue, sha, status });
          }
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
    return { notes, checklist, approvals };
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

  private async assertStagedIssue(number: number): Promise<void> {
    const issue = await this.github.getIssue(number);
    if (
      !issue ||
      issue.isPullRequest ||
      !issue.labels.includes(IN_STAGING_LABEL)
    ) {
      throw notStaged("The ticket is not in staging");
    }
  }

  /** Posts the approval comment for `headSha`, once per issue and head. */
  async approve(
    user: User,
    rawIssue: string,
    headSha: string,
  ): Promise<{ ok: true }> {
    this.assertOwner(user);
    const issue = positiveId(rawIssue, "issue");
    const run = (this.approving.get(issue) ?? Promise.resolve())
      .catch(() => {})
      .then(() => this.postApproval(issue, headSha));
    this.approving.set(issue, run);
    try {
      await run;
      return { ok: true };
    } catch (e) {
      return this.fail(e, "approve the ticket");
    } finally {
      if (this.approving.get(issue) === run) this.approving.delete(issue);
    }
  }

  // Only a PR's current head counts. A web-only deploy leaves the api's STAGED_PRS behind,
  // so a live head counts by its `staging` status and any other by STAGED_PRS.
  private async postApproval(issue: number, headSha: string): Promise<void> {
    await this.assertStagedIssue(issue);
    const { groups } = await this.staging.freshChangelog();
    const build = readBuild();
    const served = groups.some(
      (g) =>
        g.pr.headSha === headSha &&
        g.issues.some((i) => i.number === issue) &&
        (g.status === "live" ||
          build.stagedPrs.some(
            (p) => p.number === g.pr.number && p.sha === headSha,
          )),
    );
    if (!served) {
      throw notStaged("Staging does not serve that version of the ticket");
    }
    const app = (await this.github.appLogin()).toLowerCase();
    const comments = await this.github.listIssueComments(issue, () => false);
    const posted = comments.some(
      (c) =>
        c.author.toLowerCase() === app &&
        parseApprovalComment(c.body) === headSha,
    );
    if (!posted) {
      await this.github.createIssueComment(
        issue,
        buildStagingApprovalComment(headSha, build.sha),
      );
    }
    this.cache.clear();
  }

  /**
   * Adds the app login's `+1` to a checklist item. The comment is looked up
   * here: it must be a marked item by the pipeline login on a staged issue.
   */
  async markTested(user: User, rawId: string): Promise<{ ok: true }> {
    this.assertOwner(user);
    const commentId = positiveId(rawId, "commentId");
    const login = pipelineLogin()?.toLowerCase();
    try {
      const comment = await this.github.getIssueComment(commentId);
      if (
        !comment ||
        !login ||
        comment.author.toLowerCase() !== login ||
        parseChecklistComment(comment.body) === null
      ) {
        throw new NotFoundException("Not a checklist item");
      }
      await this.assertStagedIssue(comment.issue);
      await this.github.addCommentReaction(comment.id, "+1");
      this.cache.clear();
      return { ok: true };
    } catch (e) {
      return this.fail(e, "mark the item tested");
    }
  }
}
