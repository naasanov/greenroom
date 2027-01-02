import { Module } from "@nestjs/common";
import { SongDetailsService } from "./song-details.service.js";

// JobsModule, DRIZZLE, and the integration adapters are global.
@Module({
  providers: [SongDetailsService],
  exports: [SongDetailsService],
})
export class SongDetailsModule {}
