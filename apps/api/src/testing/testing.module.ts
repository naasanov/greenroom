import { Module } from "@nestjs/common";
import { StagingModule } from "../staging/staging.module.js";
import { TestingController } from "./testing.controller.js";
import { TestingTicketsController } from "./testing-tickets.controller.js";

// DRIZZLE and FakeIntegrationsRegistry come from the global Database/Integrations modules.
@Module({
  imports: [StagingModule],
  controllers: [TestingController, TestingTicketsController],
})
export class TestingModule {}
