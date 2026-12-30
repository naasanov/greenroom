import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
} from "@nestjs/common";
import { Public } from "../auth/decorators.js";
import { clearFeedbackNotesCache } from "../feedback/feedback-status.service.js";
import {
  FakeIntegrationsRegistry,
  type FakeComment,
  type GithubReaction,
} from "../integrations/index.js";
import { setTicketOwnerOverride } from "../staging/staging.ticket-owner.js";

interface SeedIssueBody {
  number?: unknown;
  labels?: unknown;
  isPullRequest?: unknown;
}

/** Fake-GitHub controls for ticket feedback specs. Mounted only in testing mode. */
@Public()
@Controller("__test__/github-tickets")
export class TestingTicketsController {
  constructor(private readonly registry: FakeIntegrationsRegistry) {}

  /** Seeds an issue (or PR) that the fake adapter's getIssue returns. */
  @Post("issues")
  @HttpCode(200)
  seedIssue(@Body() body: SeedIssueBody): { ok: true } {
    if (
      !Number.isInteger(body?.number) ||
      (body.number as number) <= 0 ||
      (body.labels !== undefined &&
        (!Array.isArray(body.labels) ||
          !body.labels.every((l) => typeof l === "string")))
    ) {
      throw new BadRequestException("number and string labels are required");
    }
    clearFeedbackNotesCache();
    this.registry.github.seedIssue({
      number: body.number as number,
      labels: (body.labels as string[] | undefined) ?? [],
      isPullRequest: body.isPullRequest === true,
    });
    return { ok: true };
  }

  /** Comments recorded by the fake, in creation order. */
  @Get("comments")
  comments(): FakeComment[] {
    return this.registry.github.recordedComments();
  }

  /** Records a comment by `author` (default: the app login), e.g. a pipeline checklist item. */
  @Post("comments")
  @HttpCode(200)
  async seedComment(
    @Body() body: { issue?: unknown; body?: unknown; author?: unknown },
  ): Promise<{ id: number }> {
    const { issue, body: text, author } = body ?? {};
    if (
      !Number.isInteger(issue) ||
      typeof text !== "string" ||
      (author !== undefined && typeof author !== "string")
    ) {
      throw new BadRequestException("issue, body and author are required");
    }
    clearFeedbackNotesCache();
    const { id } = await this.registry.github.createIssueComment(
      issue as number,
      text,
      author as string | undefined,
    );
    return { id };
  }

  /** Adds a reaction by `login` to a recorded comment and drops the notes cache. */
  @Post("reactions")
  @HttpCode(200)
  seedReaction(@Body() body: { commentId: number } & GithubReaction): {
    ok: true;
  } {
    const { commentId, content, login } = body ?? {};
    if (!this.registry.github.seedReaction(commentId, { content, login })) {
      throw new BadRequestException("unknown comment");
    }
    clearFeedbackNotesCache();
    return { ok: true };
  }

  /** Replaces the owner user id list (null restores STAGING_FEEDBACK_OWNER_IDS). */
  @Post("owners")
  @HttpCode(200)
  setOwners(@Body() body: { ids?: unknown }): { ok: true } {
    const ids = body?.ids;
    if (
      ids !== null &&
      (!Array.isArray(ids) || !ids.every((i) => typeof i === "string"))
    ) {
      throw new BadRequestException("ids must be a string array or null");
    }
    setTicketOwnerOverride(ids as string[] | null);
    return { ok: true };
  }
}
