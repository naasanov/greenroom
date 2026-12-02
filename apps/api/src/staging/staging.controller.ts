import { Controller, Get, NotFoundException } from "@nestjs/common";
import type { StagingBuild, StagingChangelog } from "@greenroom/shared";
import { readBuild } from "./staging.build.js";
import { isStaging } from "./staging.flag.js";
import { StagingService } from "./staging.service.js";

function requireStaging(): void {
  if (!isStaging()) throw new NotFoundException();
}

@Controller("staging")
export class StagingController {
  constructor(private readonly staging: StagingService) {}

  @Get("changelog")
  changelog(): Promise<StagingChangelog> {
    requireStaging();
    return this.staging.changelog();
  }

  @Get("build")
  build(): StagingBuild {
    requireStaging();
    return readBuild();
  }
}
