import {
  BadRequestException,
  Body,
  Controller,
  HttpCode,
  Get,
  Inject,
  Post,
  Query,
} from "@nestjs/common";
import { HttpAdapterHost } from "@nestjs/core";
import { eq, sql } from "drizzle-orm";
import type { User } from "@greenroom/shared";
import {
  SCENARIOS,
  isScenario,
  resetDatabase,
  seedScenario,
  songLinkCache,
  type Database,
  type SeedResult,
} from "@greenroom/db";
import { AGENT_ROUTES, type AgentRoute } from "../agent/agent-routes.js";
import {
  listExpressRoutes,
  type ListedRoute,
} from "../agent/agent-introspect.js";
import { setAgentTestOverride } from "../agent/agent.config.js";
import { Public } from "../auth/decorators.js";
import { AuthService } from "../auth/auth.service.js";
import { SessionService } from "../auth/session.service.js";
import { sessionCookieName } from "../auth/auth.constants.js";
import { CalendarInviteInboundService } from "../calendar-invites/calendar-invite-inbound.service.js";
import { CalendarInviteQueue } from "../calendar-invites/calendar-invite.queue.js";
import { CalendarInviteService } from "../calendar-invites/calendar-invite.service.js";
import { Clock } from "../clock/clock.js";
import { clearFeedbackNotesCache } from "../feedback/feedback-status.service.js";
import { DRIZZLE } from "../db/db.constants.js";
import { normalizeSourceUrl } from "../songs/source-url.js";
import {
  DriveAncestryCache,
  FakeIntegrationsRegistry,
  type FakeIssue,
  type SentCalendarInvite,
  type SentMagicLink,
  SuggestionLookupState,
  type RawRepoData,
  FAKE_APPLE_MUSIC_WRITE_FAILURES,
  FAKE_YOUTUBE_ITEM_FAILURES,
  type FakeAppleMusicPlaylist,
  type FakeAppleMusicSong,
  type FakeAppleMusicWriteFailure,
  type FakeYoutubeItemFailure,
  type FakeSongsterrMode,
  SONGSTERR,
  type SongsterrAdapter,
} from "../integrations/index.js";
import { SongsterrTokenService } from "../songsterr/songsterr-token.service.js";
import { songsterrConfig } from "../songsterr/songsterr.config.js";
import { SongsterrService } from "../songsterr/songsterr.service.js";
import { StagingService } from "../staging/staging.service.js";
import { SongDetailsService } from "../song-details/song-details.service.js";

const SONGSTERR_ENV = [
  "SONGSTERR_REFRESH_TOKEN",
  "SONGSTERR_CLIENT_ID",
  "SONGSTERR_TOKEN_ENDPOINT",
] as const;
const songsterrEnv = SONGSTERR_ENV.map((k) => [k, process.env[k]] as const);

// To add a control: inject nothing new, read/mutate the fake on `this.registry`,
// and return plain JSON. Mirror it in apps/e2e/src/test-api.ts.
@Public()
@Controller("__test__")
export class TestingController {
  private queryLog: string[] = [];

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly registry: FakeIntegrationsRegistry,
    private readonly auth: AuthService,
    private readonly sessions: SessionService,
    private readonly driveCache: DriveAncestryCache,
    private readonly lookupState: SuggestionLookupState,
    private readonly invites: CalendarInviteService,
    private readonly inviteQueue: CalendarInviteQueue,
    private readonly inbound: CalendarInviteInboundService,
    private readonly staging: StagingService,
    private readonly adapterHost: HttpAdapterHost,
    private readonly clock: Clock,
    private readonly songsterr: SongsterrService,
    @Inject(SONGSTERR) private readonly songsterrAdapter: SongsterrAdapter,
    private readonly songDetails: SongDetailsService,
  ) {
    // The postgres.js debug hook sees every statement this process sends.
    this.db.$client.options.debug = (_conn: number, query: string) => {
      this.queryLog.push(query);
      if (this.queryLog.length > 5000) this.queryLog.shift();
    };
  }

  /** SQL statements this API process issued since the last clear; `clear=1` empties the log after reading. */
  @Get("db/queries")
  queries(@Query("clear") clear?: string): string[] {
    const log = [...this.queryLog];
    if (clear === "1") this.queryLog = [];
    return log;
  }

  @Post("reset")
  @HttpCode(200)
  async reset(): Promise<{ ok: true }> {
    await resetDatabase(this.db);
    this.registry.resetAll();
    this.staging.clearCache();
    clearFeedbackNotesCache();
    this.driveCache.clear();
    this.lookupState.reset();
    this.songsterr.reset();
    for (const [k, v] of songsterrEnv) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    this.inviteQueue.reset();
    this.clock.reset();
    return { ok: true };
  }

  /** Sets the API clock to an ISO string or epoch ms; time keeps flowing from that instant. */
  @Post("clock")
  @HttpCode(200)
  setClock(@Body() body: { now?: unknown }): { ok: true } {
    const raw = body?.now;
    const ms =
      typeof raw === "number" || typeof raw === "string"
        ? new Date(raw).getTime()
        : NaN;
    if (!Number.isFinite(ms)) {
      throw new BadRequestException("now must be an ISO string or epoch ms");
    }
    this.clock.setNow(ms);
    return { ok: true };
  }

  /** Returns the API clock to real time. */
  @Post("clock/clear")
  @HttpCode(200)
  clearClock(): { ok: true } {
    this.clock.reset();
    return { ok: true };
  }

  @Post("seed")
  @HttpCode(200)
  async seed(@Body() body: { scenario?: unknown }): Promise<SeedResult> {
    if (!isScenario(body?.scenario)) {
      throw new BadRequestException(
        `scenario must be one of: ${SCENARIOS.join(", ")}`,
      );
    }
    this.registry.resetAll();
    this.driveCache.clear();
    this.lookupState.reset();
    this.inviteQueue.reset();
    return seedScenario(this.db, body.scenario);
  }

  @Get("email/magic-links")
  magicLinks(@Query("to") to?: string): { links: SentMagicLink[] } {
    const all = this.registry.email.sentMagicLinks();
    return { links: to ? all.filter((l) => l.to === to) : all };
  }

  /** Calendar invite emails the fake sent, oldest first; `clear=1` empties the log after reading. */
  @Get("email/calendar-invites")
  calendarInvites(
    @Query("to") to?: string,
    @Query("clear") clear?: string,
  ): { invites: SentCalendarInvite[] } {
    const all = this.registry.email.sentCalendarInvites();
    if (clear === "1") this.registry.email.clearCalendarInvites();
    return {
      invites: to
        ? all.filter((i) => i.to.toLowerCase() === to.toLowerCase())
        : all,
    };
  }

  /** Sends every pending calendar invite reconcile now (one band, or all). */
  @Post("calendar-invites/flush")
  @HttpCode(200)
  async calendarInvitesFlush(
    @Body() body: { bandId?: string },
  ): Promise<{ ok: true }> {
    await this.invites.flush(body?.bandId);
    return { ok: true };
  }

  /** Stores an inbound message that a signed webhook post can then fetch by id. */
  @Post("email/inbound")
  @HttpCode(200)
  addInbound(
    @Body()
    body: {
      emailId?: unknown;
      from?: unknown;
      recipients?: unknown;
      calendars?: unknown;
      authFailed?: unknown;
    },
  ): { ok: true } {
    if (
      typeof body?.emailId !== "string" ||
      typeof body.from !== "string" ||
      !Array.isArray(body.recipients) ||
      !Array.isArray(body.calendars)
    ) {
      throw new BadRequestException("emailId, from, recipients, calendars");
    }
    this.registry.email.addReceivedEmail(body.emailId, {
      from: body.from,
      recipients: body.recipients.map(String),
      calendars: body.calendars.map(String),
      authFailed: body.authFailed === true,
    });
    return { ok: true };
  }

  /** Runs a parsed inbound reply through the handler, skipping the webhook signature. */
  @Post("calendar-invites/reply")
  @HttpCode(200)
  async calendarInviteReply(
    @Body() body: { from?: unknown; to?: unknown; ics?: unknown },
  ): Promise<{ outcome: string }> {
    if (
      typeof body?.from !== "string" ||
      typeof body.to !== "string" ||
      typeof body.ics !== "string"
    ) {
      throw new BadRequestException("from, to and ics are required");
    }
    const outcome = await this.inbound.handleReply({
      from: body.from,
      recipients: [body.to],
      calendars: [body.ics],
      authFailed: false,
    });
    return { outcome };
  }

  /** Turns a user's calendar invites on or off (the later UI does this through settings). */
  @Post("calendar-invites/enabled")
  @HttpCode(200)
  async calendarInvitesEnabled(
    @Body() body: { userId?: unknown; enabled?: unknown },
  ): Promise<{ ok: true }> {
    if (
      typeof body?.userId !== "string" ||
      typeof body?.enabled !== "boolean"
    ) {
      throw new BadRequestException("userId and enabled are required");
    }
    await this.auth.updateProfile(body.userId, {
      calendarInvitesEnabled: body.enabled,
    });
    return { ok: true };
  }

  /** Issues the GitHub fake received, in creation order. */
  @Get("github/issues")
  githubIssues(): FakeIssue[] {
    return this.registry.github.createdIssues();
  }

  /** Replaces the repo data behind the staging changelog (RawRepoData shape). */
  @Post("github/changelog")
  @HttpCode(200)
  setChangelog(@Body() body: Partial<RawRepoData>): { ok: true } {
    this.registry.githubRepo.setData(body ?? {});
    this.staging.clearCache();
    return { ok: true };
  }

  /** Creates the user if needed plus a session, and returns the raw cookie. */
  @Post("login")
  @HttpCode(200)
  async login(@Body() body: { email?: unknown }): Promise<{
    user: User;
    cookie: { name: string; value: string };
  }> {
    if (typeof body?.email !== "string" || !body.email.includes("@")) {
      throw new BadRequestException("email is required");
    }
    const { user } = await this.auth.findOrCreateByEmail(
      body.email.trim().toLowerCase(),
    );
    const value = await this.sessions.create(user.id);
    return { user, cookie: { name: sessionCookieName(), value } };
  }

  /** Points the staging agent at a band and user for this process; null clears the override. */
  @Post("agent/config")
  @HttpCode(200)
  setAgentConfig(@Body() body: { bandId?: unknown; userId?: unknown } | null): {
    ok: true;
  } {
    if (!body || (body.bandId === null && body.userId === null)) {
      setAgentTestOverride(null);
      return { ok: true };
    }
    if (typeof body.bandId !== "string" || typeof body.userId !== "string") {
      throw new BadRequestException("bandId and userId are required");
    }
    setAgentTestOverride({ bandId: body.bandId, userId: body.userId });
    return { ok: true };
  }

  /** Every route on the live Express router next to the agent allowlist. */
  @Get("agent/routes")
  agentRoutes(): { routes: ListedRoute[]; allowed: readonly AgentRoute[] } {
    const app = this.adapterHost.httpAdapter.getInstance() as Parameters<
      typeof listExpressRoutes
    >[0];
    return { routes: listExpressRoutes(app), allowed: AGENT_ROUTES };
  }

  /** Makes every issued Spotify refresh token fail with invalid-grant. */
  @Post("spotify/revoke-refresh-tokens")
  @HttpCode(200)
  revokeSpotifyRefreshTokens(): { ok: true } {
    this.registry.spotify.revokeRefreshTokens();
    return { ok: true };
  }

  /** Playlists the Spotify fake created through export, in creation order. */
  @Get("spotify/created-playlists")
  spotifyCreatedPlaylists(): {
    id: string;
    name: string;
    isPublic: boolean;
    trackIds: string[];
  }[] {
    return this.registry.spotify.createdPlaylists();
  }

  /** Makes every issued Google refresh token fail with invalid-grant. */
  @Post("google/revoke-refresh-tokens")
  @HttpCode(200)
  revokeGoogleRefreshTokens(): { ok: true } {
    this.registry.googleOAuth.revokeAllRefreshTokens();
    return { ok: true };
  }

  /** Playlists the YouTube fake created through export, in creation order. */
  @Get("youtube/created-playlists")
  youtubeCreatedPlaylists(): {
    id: string;
    name: string;
    isPublic: boolean;
    videoIds: string[];
  }[] {
    return this.registry.youtube.createdPlaylists();
  }

  /** Makes YouTube playlist writes fail as if the daily quota ran out. */
  @Post("youtube/quota-exceeded")
  @HttpCode(200)
  setYoutubeQuotaExceeded(@Body() body: { on?: boolean }): { ok: true } {
    this.registry.youtube.setQuotaExceeded(body.on !== false);
    return { ok: true };
  }

  /** Makes YouTube refuse the given video ids when they are added to a playlist. */
  @Post("youtube/unavailable-videos")
  @HttpCode(200)
  setYoutubeUnavailableVideos(@Body() body: { ids?: string[] }): {
    ok: true;
  } {
    this.registry.youtube.setUnavailableVideos(body.ids ?? []);
    return { ok: true };
  }

  /** Stops YouTube item writes after `after` saved videos; no `failure` clears it. */
  @Post("youtube/item-failure")
  @HttpCode(200)
  setYoutubeItemFailure(
    @Body() body: { after?: number; failure?: FakeYoutubeItemFailure },
  ): { ok: true } {
    const { after = 0, failure } = body;
    if (failure && !FAKE_YOUTUBE_ITEM_FAILURES.includes(failure)) {
      throw new BadRequestException(
        `failure must be one of: ${FAKE_YOUTUBE_ITEM_FAILURES.join(", ")}`,
      );
    }
    this.registry.youtube.setItemFailure(failure ? { after, failure } : null);
    return { ok: true };
  }

  /** Runs one pass of the song details refresh job and waits for it. */
  @Post("song-details/refresh")
  @HttpCode(200)
  async refreshSongDetails(): Promise<{ ok: true }> {
    await this.songDetails.run();
    return { ok: true };
  }

  /** Adds or replaces a Spotify fake track; `removed` takes it off Spotify. */
  @Post("spotify/tracks")
  @HttpCode(200)
  setSpotifyTrack(
    @Body()
    body: {
      id: string;
      removed?: boolean;
      title?: string;
      artist?: string;
      durationMs?: number;
      albumArtUrl?: string | null;
    },
  ): { ok: true } {
    const { id, removed, title = "", artist = "", durationMs = 0 } = body;
    if (removed) {
      this.registry.spotify.removeTrack(id);
    } else {
      this.registry.spotify.seedTrack({
        id,
        uri: `spotify:track:${id}`,
        url: `https://open.spotify.com/track/${id}`,
        title,
        artists: [artist],
        album: title,
        albumArtUrl: body.albumArtUrl ?? null,
        durationMs,
      });
    }
    return { ok: true };
  }

  /** Makes Spotify track lookups fail as rate limited. */
  @Post("spotify/lookup-failure")
  @HttpCode(200)
  setSpotifyLookupFailure(
    @Body() body: { on?: boolean; retryAfterSeconds?: number },
  ): { ok: true } {
    const { on = true, retryAfterSeconds } = body;
    this.registry.spotify.setLookupFailure(on ? { retryAfterSeconds } : null);
    return { ok: true };
  }

  /** Sets a YouTube fake video's length; `removed` takes it off YouTube. */
  @Post("youtube/videos")
  @HttpCode(200)
  setYoutubeVideo(
    @Body()
    body: {
      videoId: string;
      removed?: boolean;
      durationSeconds?: number;
    },
  ): { ok: true } {
    const { videoId, removed, durationSeconds = null } = body;
    if (removed) {
      this.registry.youtube.removeVideo(videoId);
    } else {
      this.registry.youtube.seedVideo({
        videoId,
        title: videoId,
        channelName: "",
        thumbnailUrl: "",
        durationSeconds,
      });
    }
    return { ok: true };
  }

  /** Makes YouTube length reads fail as an upstream error. */
  @Post("youtube/length-failure")
  @HttpCode(200)
  setYoutubeLengthFailure(@Body() body: { on?: boolean }): { ok: true } {
    this.registry.youtube.setLengthFailure(body.on !== false);
    return { ok: true };
  }

  /** Seeds the MusicLink fake: links (platform to URL) for a source URL. */
  @Post("musiclink/seed")
  @HttpCode(200)
  seedMusicLink(
    @Body() body: { sourceUrl: string; links: Record<string, string> },
  ): {
    ok: true;
  } {
    this.registry.musiclink.seedLinks(body.sourceUrl, body.links);
    return { ok: true };
  }

  /** Makes the MusicLink fake fail every lookup, optionally with a Retry-After. */
  @Post("suggestions/failing")
  @HttpCode(200)
  setSuggestionsFailing(
    @Body() body: { musiclink?: boolean; retryAfterSeconds?: number },
  ): {
    ok: true;
  } {
    if (body.musiclink !== undefined) {
      this.registry.musiclink.setFailing(
        body.musiclink,
        body.retryAfterSeconds,
      );
    }
    return { ok: true };
  }

  /** Lookups the MusicLink fake received since the last reset. */
  @Get("suggestions/calls")
  suggestionCalls(): { musiclink: string[] } {
    return { musiclink: this.registry.musiclink.lookups() };
  }

  /** Makes the Ultimate Guitar fake throw UgUnavailableError on every call. */
  @Post("ug/failing")
  @HttpCode(200)
  setUgFailing(@Body() body: { failing: boolean }): { ok: true } {
    this.registry.ultimateGuitar.setFailing(body.failing);
    return { ok: true };
  }

  /** Searches and tab fetches the Ultimate Guitar fake received since reset. */
  @Get("ug/calls")
  ugCalls(): { searches: string[]; fetches: string[] } {
    return {
      searches: this.registry.ultimateGuitar.searches(),
      fetches: this.registry.ultimateGuitar.fetches(),
    };
  }

  /** Ages a cached link row by N days, as if it was fetched that long ago. */
  @Post("suggestions/age")
  @HttpCode(200)
  async ageLinkCache(
    @Body() body: { sourceUrl: string; days: number },
  ): Promise<{ ok: true; aged: boolean }> {
    const key = normalizeSourceUrl(body.sourceUrl);
    if (!key) throw new BadRequestException("sourceUrl is not allowed");
    const rows = await this.db
      .update(songLinkCache)
      .set({
        fetchedAt: sql`${songLinkCache.fetchedAt} - make_interval(days => ${body.days})`,
      })
      .where(eq(songLinkCache.sourceUrl, key))
      .returning({ sourceUrl: songLinkCache.sourceUrl });
    this.lookupState.clearCache();
    return { ok: true, aged: rows.length > 0 };
  }

  /** Drops the in-memory suggestion layer so the next lookup reads the table. */
  @Post("suggestions/clear-memory")
  @HttpCode(200)
  clearSuggestionMemory(): { ok: true } {
    this.lookupState.clearCache();
    return { ok: true };
  }

  /** The stored link-cache row for a source URL, or null. */
  @Get("suggestions/cache-row")
  async linkCacheRow(@Query("sourceUrl") sourceUrl: string): Promise<{
    row: { links: Record<string, string>; fetchedAt: string } | null;
  }> {
    const key = normalizeSourceUrl(sourceUrl);
    if (!key) return { row: null };
    const [row] = await this.db
      .select()
      .from(songLinkCache)
      .where(eq(songLinkCache.sourceUrl, key));
    return {
      row: row
        ? { links: row.links, fetchedAt: row.fetchedAt.toISOString() }
        : null,
    };
  }

  /** Changes how the Songsterr fake behaves, and the refresh token setting ("" unsets it). */
  @Post("songsterr")
  @HttpCode(200)
  setSongsterr(
    @Body()
    body: {
      mode?: FakeSongsterrMode;
      searchDelayMs?: number;
      refreshDelayMs?: number;
      rejectSearches?: number;
      refreshToken?: string;
    },
  ): { ok: true } {
    this.registry.songsterr.configure(body);
    if (body.refreshToken !== undefined) {
      process.env.SONGSTERR_REFRESH_TOKEN = body.refreshToken;
    }
    return { ok: true };
  }

  /** Searches and token refreshes the Songsterr fake received since reset. */
  @Get("songsterr/calls")
  songsterrCalls(): { searches: string[]; refreshes: number } {
    return this.registry.songsterr.calls();
  }

  /** Asks two separate token services at once, as two API processes would. */
  /** Adds songs to the Apple Music fake's catalog. */
  @Post("apple-music/songs")
  @HttpCode(200)
  addAppleMusicSongs(@Body() body: { songs: FakeAppleMusicSong[] }): {
    ok: true;
  } {
    this.registry.appleMusic.addSongs(body.songs);
    return { ok: true };
  }

  /** Playlists the Apple Music fake created through export, in creation order. */
  @Get("apple-music/created-playlists")
  appleMusicCreatedPlaylists(): FakeAppleMusicPlaylist[] {
    return this.registry.appleMusic.createdPlaylists();
  }

  /** Makes Apple Music library writes fail; `null` clears it. */
  @Post("apple-music/write-failure")
  @HttpCode(200)
  setAppleMusicWriteFailure(
    @Body() body: { failure: FakeAppleMusicWriteFailure | null },
  ): { ok: true } {
    const { failure } = body;
    if (failure && !FAKE_APPLE_MUSIC_WRITE_FAILURES.includes(failure))
      throw new BadRequestException("Unknown failure");
    this.registry.appleMusic.setWriteFailure(failure);
    return { ok: true };
  }

  /** False makes Apple Music behave like a server without its settings. */
  @Post("apple-music/available")
  @HttpCode(200)
  setAppleMusicAvailable(@Body() body: { available: boolean }): { ok: true } {
    this.registry.appleMusic.setAvailable(body.available);
    return { ok: true };
  }

  /** The next Apple Music call fails as if Apple kept refusing the developer token. */
  @Post("apple-music/refuse-developer-token")
  @HttpCode(200)
  refuseAppleMusicDeveloperToken(): { ok: true } {
    this.registry.appleMusic.refuseDeveloperToken();
    return { ok: true };
  }

  @Post("songsterr/concurrent-tokens")
  @HttpCode(200)
  async concurrentSongsterrTokens(): Promise<{ tokens: (string | null)[] }> {
    const config = songsterrConfig();
    if (!config) throw new BadRequestException("Songsterr is not configured");
    const service = () =>
      new SongsterrTokenService(this.db, this.songsterrAdapter);
    return {
      tokens: await Promise.all([
        service().accessToken(config),
        service().accessToken(config),
      ]),
    };
  }
}
