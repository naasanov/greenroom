import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import {
  feedbackSchema,
  stagingApprovalSchema,
  type FeedbackInput,
  type FeedbackResult,
  type StagingApprovalInput,
  type TicketNotes,
  type User,
} from "@greenroom/shared";
import { CurrentUser } from "../auth/decorators.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { FeedbackStatusService } from "./feedback-status.service.js";
import { FeedbackService } from "./feedback.service.js";

@Controller("feedback")
export class FeedbackController {
  constructor(
    private readonly feedback: FeedbackService,
    private readonly status: FeedbackStatusService,
  ) {}

  /** Ticket feedback notes and checklist items on the staged issues with their status (owner only). */
  @Get("status")
  notes(@CurrentUser() user: User): Promise<TicketNotes> {
    return this.status.list(user);
  }

  /** Adds the app's `+1` to a pipeline checklist item (owner only, staged issues only). */
  @Post("checklist/:commentId/tested")
  @HttpCode(200)
  markTested(
    @CurrentUser() user: User,
    @Param("commentId") commentId: string,
  ): Promise<{ ok: true }> {
    return this.status.markTested(user, commentId);
  }

  /** Posts the prod approval comment on a staged issue (owner only). */
  @Post("tickets/:issue/approval")
  @HttpCode(200)
  approve(
    @CurrentUser() user: User,
    @Param("issue") issue: string,
    @Body(new ZodPipe(stagingApprovalSchema)) body: StagingApprovalInput,
  ): Promise<{ ok: true }> {
    return this.status.approve(user, issue, body.headSha);
  }

  @Post()
  @HttpCode(201)
  submit(
    @CurrentUser() user: User,
    @Body(new ZodPipe(feedbackSchema)) body: FeedbackInput,
  ): Promise<FeedbackResult> {
    return this.feedback.submit(user, body);
  }
}
