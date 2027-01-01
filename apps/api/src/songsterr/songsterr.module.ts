import { Module } from "@nestjs/common";
import { BandsModule } from "../bands/bands.module.js";
import { SongsterrTokenService } from "./songsterr-token.service.js";
import { SongsterrController } from "./songsterr.controller.js";
import { SongsterrService } from "./songsterr.service.js";

// DRIZZLE and the integration adapters are global.
@Module({
  imports: [BandsModule],
  controllers: [SongsterrController],
  providers: [SongsterrService, SongsterrTokenService],
  exports: [SongsterrService],
})
export class SongsterrModule {}
