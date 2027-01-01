import { Module } from "@nestjs/common";
import { ThrottlerModule } from "@nestjs/throttler";
import { AppleMusicModule } from "../apple-music/index.js";
import { BandsModule } from "../bands/bands.module.js";
import { SpotifyConnectModule } from "../spotify-connect/spotify-connect.module.js";
import { AppleMusicExportService } from "./apple-music-export.service.js";
import { AppleMusicPlaylistsService } from "./apple-music-playlists.service.js";
import { ExportService } from "./export.service.js";
import { ImportsService } from "./imports.service.js";
import { playlistImportThrottle } from "./playlist-import-throttle.js";
import { ReferenceSuggestionsService } from "./reference-suggestions.service.js";
import { YoutubeConnectModule } from "../youtube-connect/youtube-connect.module.js";
import { SmartAddService } from "./smart-add.service.js";
import { YoutubeExportService } from "./youtube-export.service.js";
import { SongsController } from "./songs.controller.js";
import { SongsService } from "./songs.service.js";

// JobsModule, DRIZZLE, and the integration adapters are global.
@Module({
  imports: [
    AppleMusicModule,
    BandsModule,
    SpotifyConnectModule,
    ThrottlerModule.forRoot({ throttlers: [playlistImportThrottle] }),
    YoutubeConnectModule,
  ],
  controllers: [SongsController],
  providers: [
    SongsService,
    SmartAddService,
    ImportsService,
    ExportService,
    YoutubeExportService,
    AppleMusicExportService,
    AppleMusicPlaylistsService,
    ReferenceSuggestionsService,
  ],
  exports: [
    SongsService,
    ExportService,
    YoutubeExportService,
    AppleMusicExportService,
  ],
})
export class SongsModule {}
