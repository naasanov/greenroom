import { Module } from "@nestjs/common";
import { AppleMusicConnectionsService } from "./apple-music-connections.service.js";
import { AppleMusicController } from "./apple-music.controller.js";

// DRIZZLE and the integration adapters are global.
@Module({
  controllers: [AppleMusicController],
  providers: [AppleMusicConnectionsService],
  exports: [AppleMusicConnectionsService],
})
export class AppleMusicModule {}
