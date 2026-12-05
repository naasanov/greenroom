import { Controller, Get, NotFoundException, Req } from "@nestjs/common";
import type { StagingBuild, StagingChangelog, User } from "@greenroom/shared";
import { CurrentUser } from "../auth/decorators.js";
import type { AgentRequest } from "../agent/agent.types.js";
import { readBuild } from "./staging.build.js";
import { isStaging } from "./staging.flag.js";
import { StagingService } from "./staging.service.js";
import { isTicketFeedbackOwner } from "./staging.ticket-owner.js";

function requireStaging(): void {
  if (!isStaging()) throw new NotFoundException();
}

@Controller("staging")
export class StagingController {
  constructor(private readonly staging: StagingService) {}

  @Get("changelog")
  async changelog(
    @CurrentUser() user: User,
    @Req() req: AgentRequest,
  ): Promise<StagingChangelog> {
    requireStaging();
    const data = await this.staging.changelog();
    return {
      ...data,
      // The agent acts as the owner but can never send feedback.
      ticketFeedback: !req.agent && isTicketFeedbackOwner(user.id),
    };
  }

  @Get("build")
  build(): StagingBuild {
    requireStaging();
    return readBuild();
  }
}
