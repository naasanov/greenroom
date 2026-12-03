import { Controller, Get, NotFoundException } from "@nestjs/common";
import type { StagingBuild, StagingChangelog, User } from "@greenroom/shared";
import { CurrentUser } from "../auth/decorators.js";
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
  async changelog(@CurrentUser() user: User): Promise<StagingChangelog> {
    requireStaging();
    const data = await this.staging.changelog();
    return { ...data, ticketFeedback: isTicketFeedbackOwner(user.id) };
  }

  @Get("build")
  build(): StagingBuild {
    requireStaging();
    return readBuild();
  }
}
