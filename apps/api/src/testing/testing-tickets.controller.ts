import {
  BadRequestException,
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
} from "@nestjs/common";
import { Public } from "../auth/decorators.js";
import {
  FakeIntegrationsRegistry,
  type FakeComment,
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
