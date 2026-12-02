import { Module } from "@nestjs/common";
import { StagingModule } from "../staging/staging.module.js";
import { TestingController } from "./testing.controller.js";

// DRIZZLE and FakeIntegrationsRegistry come from the global Database/Integrations modules.
@Module({ imports: [StagingModule], controllers: [TestingController] })
export class TestingModule {}
