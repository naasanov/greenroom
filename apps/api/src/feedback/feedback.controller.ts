import { Body, Controller, Get, HttpCode, Param, Post } from "@nestjs/common";
import {
  feedbackSchema,
  type FeedbackInput,
  type FeedbackResult,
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

  @Post()
  @HttpCode(201)
  submit(
    @CurrentUser() user: User,
    @Body(new ZodPipe(feedbackSchema)) body: FeedbackInput,
  ): Promise<FeedbackResult> {
    return this.feedback.submit(user, body);
  }
}
