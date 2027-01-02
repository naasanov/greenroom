import { Module } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";
import { ExceptionLoggingFilter } from "./common/exception-logging.filter.js";
import { AppleMusicModule } from "./apple-music/index.js";
import { AccountModule } from "./account/account.module.js";
import { AgentModule } from "./agent/agent.module.js";
import { AuthModule } from "./auth/auth.module.js";
import { BandsModule } from "./bands/bands.module.js";
import { CalendarInviteModule } from "./calendar-invites/calendar-invite.module.js";
import { ChordsModule } from "./chords/chords.module.js";
import { AudioMarkersModule } from "./audio-markers/audio-markers.module.js";
import { DatabaseModule } from "./db/db.module.js";
import { EventsModule } from "./events/events.module.js";
import { FeedbackModule } from "./feedback/feedback.module.js";
import { GoogleConnectModule } from "./google-connect/google-connect.module.js";
import { HealthController } from "./health.controller.js";
import { IntegrationsModule } from "./integrations/index.js";
import { JobsModule } from "./jobs/jobs.module.js";
import { LineupsModule } from "./lineups/lineups.module.js";
import { FilesModule } from "./files/files.module.js";
import { MediaModule } from "./media/media.module.js";
import { LinksModule } from "./links/links.module.js";
import { PublicCalendarModule } from "./public-calendar/public-calendar.module.js";
import { LinkPreviewModule } from "./link-preview/link-preview.module.js";
import { SetlistsModule } from "./setlists/setlists.module.js";
import { SongDetailsModule } from "./song-details/song-details.module.js";
import { SongsterrModule } from "./songsterr/songsterr.module.js";
import { SongsModule } from "./songs/songs.module.js";
import { SpotifyConnectModule } from "./spotify-connect/spotify-connect.module.js";
import { StagingModule } from "./staging/staging.module.js";
import { stagingLoginEnabled } from "./staging-login/staging-login.enabled.js";
import { StagingLoginModule } from "./staging-login/staging-login.module.js";
import { testingEnabled } from "./testing/testing.enabled.js";
import { TestingModule } from "./testing/testing.module.js";
import { YoutubeConnectModule } from "./youtube-connect/youtube-connect.module.js";
import { ClockModule } from "./clock/clock.module.js";

@Module({
  imports: [
    ClockModule,
    DatabaseModule,
    IntegrationsModule,
    AuthModule,
    AgentModule,
    AccountModule,
    AppleMusicModule,
    BandsModule,
    EventsModule,
    JobsModule,
    SongsModule,
    SongDetailsModule,
    ChordsModule,
    SongsterrModule,
    AudioMarkersModule,
    SpotifyConnectModule,
    YoutubeConnectModule,
    GoogleConnectModule,
    CalendarInviteModule,
    SetlistsModule,
    LineupsModule,
    LinksModule,
    MediaModule,
    FilesModule,
    PublicCalendarModule,
    LinkPreviewModule,
    FeedbackModule,
    StagingModule,
    // The test-control API is only registered with fakes outside production.
    ...(testingEnabled() ? [TestingModule] : []),
    // Passcode sign-in stands in for Google when fakes run with a passcode secret.
    ...(stagingLoginEnabled() ? [StagingLoginModule] : []),
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_FILTER, useClass: ExceptionLoggingFilter }],
})
export class AppModule {}
