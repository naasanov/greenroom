import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { bands, memberships, type Database } from "@greenroom/db";
import {
  buildFeedbackBody,
  buildStagingFeedbackComment,
  FEEDBACK_CATEGORIES,
  FEEDBACK_ERROR_CODES,
  feedbackIdMarker,
  type FeedbackInput,
  type FeedbackResult,
  type User,
} from "@greenroom/shared";
import { DRIZZLE } from "../db/db.constants.js";
import {
  GITHUB,
  GithubNotConfiguredError,
  type GithubAdapter,
} from "../integrations/github/github.adapter.js";
import { IN_STAGING_LABEL } from "../integrations/github/github-repo.mapping.js";
import { readBuild } from "../staging/staging.build.js";
import { isTicketFeedbackOwner } from "../staging/staging.ticket-owner.js";
import { clock } from "../clock/clock.js";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_PER_WINDOW = 5;
const TITLE_MAX = 80;
const RETRY_LOOKBACK_MS = 7 * 24 * 60 * 60 * 1000;
const ISSUE_LABEL = "feedback";

/** Comma-separated emails in FEEDBACK_RATE_LIMIT_EXEMPT_EMAILS skip the cap. */
function isRateExempt(email: string): boolean {
  const raw = process.env.FEEDBACK_RATE_LIMIT_EXEMPT_EMAILS ?? "";
  return raw
    .split(",")
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());
}

/** Single-line title from the message when none was given. */
export function deriveTitle(message: string): string {
  const line = message.replace(/\s+/g, " ").trim();
  const text =
    line.length > TITLE_MAX ? `${line.slice(0, TITLE_MAX - 3)}...` : line;
  return `Feedback: ${text}`;
}

/** Turns member feedback into labelled GitHub issues, rate limited per user. */
@Injectable()
export class FeedbackService {
  private readonly log = new Logger(FeedbackService.name);
  private readonly sent = new Map<string, number[]>();
  /** In-flight and delivered submissions, keyed by user and submissionId. */
  private readonly deliveries = new Map<
    string,
    { at: number; result: Promise<FeedbackResult> }
  >();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(GITHUB) private readonly github: GithubAdapter,
  ) {}

  /** Records an attempt for the user or throws 429 past the hourly cap. */
  private checkRate(userId: string): void {
    const now = clock.now();
    const recent = (this.sent.get(userId) ?? []).filter(
      (t) => now - t < WINDOW_MS,
    );
    if (recent.length >= MAX_PER_WINDOW) {
      this.sent.set(userId, recent);
      throw new HttpException(
        {
          code: FEEDBACK_ERROR_CODES.rateLimited,
          message: "Too much feedback sent recently. Please try again later.",
        },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    recent.push(now);
    this.sent.set(userId, recent);
  }

  private async bandName(userId: string, bandId?: string) {
    if (!bandId) return null;
    const [row] = await this.db
      .select({ name: bands.name })
      .from(memberships)
      .innerJoin(bands, eq(bands.id, memberships.bandId))
      .where(
        and(
          eq(memberships.bandId, bandId),
          eq(memberships.userId, userId),
          isNull(memberships.leftAt),
        ),
      );
    return row?.name ?? null;
  }

  private async submitTicket(
    user: User,
    input: FeedbackInput & { ticket: number },
  ): Promise<FeedbackResult> {
    if (!isTicketFeedbackOwner(user.id)) {
      throw new ForbiddenException({
        code: FEEDBACK_ERROR_CODES.ticketNotAllowed,
        message: "Ticket feedback is not available",
      });
    }
    if (!isRateExempt(user.email)) this.checkRate(user.id);
    try {
      // Looked up before the staged check: a posted note stays posted.
      if (
        input.retry &&
        input.submissionId &&
        (await this.github.hasCommentWith(
          input.ticket,
          feedbackIdMarker(input.submissionId),
          new Date(clock.now() - RETRY_LOOKBACK_MS),
        ))
      ) {
        return { ok: true };
      }
      const issue = await this.github.getIssue(input.ticket);
      if (
        !issue ||
        issue.isPullRequest ||
        !issue.labels.includes(IN_STAGING_LABEL)
      ) {
        throw new ConflictException({
          code: FEEDBACK_ERROR_CODES.ticketNotStaged,
          message: "That ticket is not in staging",
        });
      }
      await this.github.createIssueComment(
        input.ticket,
        buildStagingFeedbackComment({
          note: input.message,
          pageUrl: input.pageUrl,
          buildSha: input.buildSha ?? readBuild().sha,
          submissionId: input.submissionId,
        }),
      );
    } catch (e) {
      if (e instanceof HttpException) throw e;
      this.rethrowGithub(e, "Ticket comment failed");
    }
    return { ok: true };
  }

  private rethrowGithub(e: unknown, fallback: string): never {
    if (e instanceof GithubNotConfiguredError) {
      throw new ServiceUnavailableException({
        code: FEEDBACK_ERROR_CODES.notConfigured,
        message: "Feedback is not configured",
      });
    }
    this.log.error(e instanceof Error ? e.message : fallback);
    throw new HttpException("Could not send feedback", HttpStatus.BAD_GATEWAY);
  }

  /**
   * Posts each submissionId once. Concurrent and repeat attempts share one
   * result here; after a restart, `retry` finds the marker on GitHub.
   */
  submit(user: User, input: FeedbackInput): Promise<FeedbackResult> {
    if (!input.submissionId) return this.deliver(user, input);
    const now = clock.now();
    for (const [k, d] of this.deliveries) {
      if (now - d.at >= WINDOW_MS) this.deliveries.delete(k);
    }
    const key = `${user.id}:${input.submissionId}`;
    const known = this.deliveries.get(key);
    if (known) return known.result;
    const result = this.deliver(user, input);
    this.deliveries.set(key, { at: now, result });
    result.catch(() => this.deliveries.delete(key));
    return result;
  }

  private async deliver(
    user: User,
    input: FeedbackInput,
  ): Promise<FeedbackResult> {
    if (input.ticket !== undefined) {
      return this.submitTicket(user, { ...input, ticket: input.ticket });
    }
    if (!isRateExempt(user.email)) this.checkRate(user.id);
    if (input.retry && input.submissionId) {
      try {
        const marker = feedbackIdMarker(input.submissionId);
        if (await this.github.hasIssueWith(ISSUE_LABEL, marker)) {
          return { ok: true };
        }
      } catch (e) {
        this.rethrowGithub(e, "Issue lookup failed");
      }
    }
    const band = await this.bandName(user.id, input.bandId);
    const category = FEEDBACK_CATEGORIES.find(
      (c) => c.value === input.category,
    );
    const body = buildFeedbackBody({
      message: input.message,
      displayName: user.displayName,
      email: user.email,
      band,
      category: category?.label,
      area: input.area,
      pageUrl: input.pageUrl,
      userAgent: input.userAgent,
      submissionId: input.submissionId,
    });
    try {
      await this.github.createIssue({
        title: input.title ?? deriveTitle(input.message),
        body,
        labels: [ISSUE_LABEL],
      });
    } catch (e) {
      this.rethrowGithub(e, "Issue creation failed");
    }
    return { ok: true };
  }
}
