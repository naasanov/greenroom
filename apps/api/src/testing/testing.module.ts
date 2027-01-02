import { Module } from "@nestjs/common";
import { SongDetailsModule } from "../song-details/song-details.module.js";
import { SongsterrModule } from "../songsterr/songsterr.module.js";
import { StagingModule } from "../staging/staging.module.js";
import { TestingController } from "./testing.controller.js";
import { TestingTicketsController } from "./testing-tickets.controller.js";

// DRIZZLE and FakeIntegrationsRegistry come from the global Database/Integrations modules.
@Module({
  imports: [StagingModule, SongsterrModule, SongDetailsModule],
  controllers: [TestingController, TestingTicketsController],
})
export class TestingModule {}
