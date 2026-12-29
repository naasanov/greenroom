import { Module } from "@nestjs/common";
import { StagingModule } from "../staging/staging.module.js";
import { FeedbackController } from "./feedback.controller.js";
import { FeedbackStatusService } from "./feedback-status.service.js";
import { FeedbackService } from "./feedback.service.js";

@Module({
  imports: [StagingModule],
  controllers: [FeedbackController],
  providers: [FeedbackService, FeedbackStatusService],
  exports: [FeedbackStatusService],
})
export class FeedbackModule {}
