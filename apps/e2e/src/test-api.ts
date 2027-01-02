import type { APIRequestContext } from "@playwright/test";
import type { Scenario, SeedResult } from "@greenroom/db";

type SeedFor<S extends Scenario> = Extract<SeedResult, { scenario: S }>;

export interface MagicLink {
  to: string;
  link: string;
}

/** A calendar invite email captured by the email fake. */
export interface CalendarInviteEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  ics: string;
  method: "REQUEST" | "CANCEL";
  from?: string;
  sentAt: string;
}

interface ChangelogCommit {
  sha: string;
  summary: string;
  authoredAt: string;
  parentCount: number;
}

/** Mirrors the api's RawRepoData; every field is optional and defaults to empty. */
export interface ChangelogRepoData {
  prs?: {
    number: number;
    title: string;
    url: string;
    headSha: string;
    isCrossRepository: boolean;
    stagingState: string | null;
    issues: {
      number: number;
      title: string;
      url: string;
      labels: string[];
      openPath?: string | null;
    }[];
    commits: ChangelogCommit[];
  }[];
  mainHistory?: (ChangelogCommit & { stagingState: string | null })[];
  onMain?: ChangelogCommit[];
}

export interface User {
  id: string;
  email: string;
  displayName: string;
  avatarUrl: string | null;
}

export interface LoginResult {
  user: User;
  cookie: { name: string; value: string };
}

export interface AgentRoutes {
  routes: { method: string; path: string }[];
  allowed: { method: string; path: string; scope: "band" | "shell" }[];
}

/** Typed client for the API's /__test__ control endpoints. */
export class TestApi {
  constructor(private readonly request: APIRequestContext) {}

  private async call<T>(
    method: "get" | "post",
    path: string,
    options?: Parameters<APIRequestContext["post"]>[1],
  ): Promise<T> {
    const res = await this.request[method](`/__test__/${path}`, options);
    if (!res.ok()) {
      throw new Error(
        `/__test__/${path} -> ${res.status()}: ${await res.text()}`,
      );
    }
    return (await res.json()) as T;
  }

  /** Truncates every app table and resets all fakes. */
  async reset(): Promise<void> {
    await this.call("post", "reset");
  }

  /** Sets the API clock to this instant; time keeps flowing from it. `reset` restores real time. */
  async setClock(date: Date): Promise<void> {
    await this.call("post", "clock", { data: { now: date.toISOString() } });
  }

  /** Returns the API clock to real time. */
  async clearClock(): Promise<void> {
    await this.call("post", "clock/clear");
  }

  /** Resets, then loads a scenario. Returns the fixture ids and handles. */
  seed<S extends Scenario>(scenario: S): Promise<SeedFor<S>> {
    return this.call("post", "seed", { data: { scenario } });
  }

  /** Magic links the email fake has "sent" to this address, oldest first. */
  async magicLinksFor(email: string): Promise<MagicLink[]> {
    const { links } = await this.call<{ links: MagicLink[] }>(
      "get",
      "email/magic-links",
      { params: { to: email } },
    );
    return links;
  }

  /** SQL statements the API issued since the last clear; `clear` empties the log after reading. */
  async dbQueries(clear = false): Promise<string[]> {
    return this.call<string[]>("get", "db/queries", {
      params: clear ? { clear: "1" } : {},
    });
  }

  /** Calendar invite emails the fake captured (optionally for one address); `clear` empties the log. */
  async calendarInvitesFor(
    to?: string,
    clear = false,
  ): Promise<CalendarInviteEmail[]> {
    const { invites } = await this.call<{ invites: CalendarInviteEmail[] }>(
      "get",
      "email/calendar-invites",
      { params: { ...(to ? { to } : {}), ...(clear ? { clear: "1" } : {}) } },
    );
    return invites;
  }

  /** Sends every pending calendar invite now (one band, or all). */
  async calendarInvitesFlush(bandId?: string): Promise<void> {
    await this.call("post", "calendar-invites/flush", { data: { bandId } });
  }

  /** Stores an inbound message so a signed webhook post can fetch it by id. */
  async addInboundEmail(input: {
    emailId: string;
    from: string;
    recipients: string[];
    calendars: string[];
    authFailed?: boolean;
  }): Promise<void> {
    await this.call("post", "email/inbound", { data: input });
  }

  /** Runs a parsed reply through the inbound handler without the webhook signature. */
  async calendarInviteReply(input: {
    from: string;
    to: string;
    ics: string;
  }): Promise<string> {
    const { outcome } = await this.call<{ outcome: string }>(
      "post",
      "calendar-invites/reply",
      { data: input },
    );
    return outcome;
  }

  /** Turns a user's calendar invites on or off. */
  async calendarInvitesEnabled(
    userId: string,
    enabled: boolean,
  ): Promise<void> {
    await this.call("post", "calendar-invites/enabled", {
      data: { userId, enabled },
    });
  }

  /** Creates the user if needed plus a session; returns the raw session cookie. */
  login(email: string): Promise<LoginResult> {
    return this.call("post", "login", { data: { email } });
  }

  /** Replaces the repo data behind the staging changelog. */
  async setChangelog(data: ChangelogRepoData): Promise<void> {
    await this.call("post", "github/changelog", { data });
  }

  /** Issues the GitHub fake received, in creation order. */
  async githubIssues(): Promise<
    {
      number: number;
      url: string;
      title: string;
      body: string;
      labels: string[];
    }[]
  > {
    return this.call("get", "github/issues");
  }

  /** Points the staging agent at a band and user; `null` clears the override. */
  async setAgentConfig(
    config: { bandId: string; userId: string } | null,
  ): Promise<void> {
    await this.call("post", "agent/config", {
      data: config ?? { bandId: null, userId: null },
    });
  }

  /** Every route on the live router plus the agent allowlist. */
  async agentRoutes(): Promise<AgentRoutes> {
    return this.call("get", "agent/routes");
  }

  /** Makes the Spotify fake reject every issued refresh token. */
  async revokeSpotifyRefreshTokens(): Promise<void> {
    await this.call("post", "spotify/revoke-refresh-tokens");
  }

  /** Playlists created in the Spotify fake by export, in creation order. */
  async spotifyCreatedPlaylists(): Promise<
    { id: string; name: string; isPublic: boolean; trackIds: string[] }[]
  > {
    return this.call("get", "spotify/created-playlists");
  }

  /** Makes the Google fake reject every issued refresh token. */
  async revokeGoogleRefreshTokens(): Promise<void> {
    await this.call("post", "google/revoke-refresh-tokens");
  }

  /** Playlists created in the YouTube fake by export, in creation order. */
  async youtubeCreatedPlaylists(): Promise<
    { id: string; name: string; isPublic: boolean; videoIds: string[] }[]
  > {
    return this.call("get", "youtube/created-playlists");
  }

  /** Adds songs to the Apple Music fake's catalog. */
  async addAppleMusicSongs(
    songs: {
      id: string;
      name: string;
      artistName: string;
      durationMs: number | null;
      equivalentOf?: string;
    }[],
  ): Promise<void> {
    await this.call("post", "apple-music/songs", { data: { songs } });
  }

  /** Playlists created in the Apple Music fake by export, in creation order. */
  async appleMusicCreatedPlaylists(): Promise<
    { id: string; name: string; description: string; songIds: string[] }[]
  > {
    return this.call("get", "apple-music/created-playlists");
  }

  /** Makes Apple Music library writes fail; `null` clears it. */
  async setAppleMusicWriteFailure(
    failure: "expired" | "no-subscription" | "tracks-error" | null,
  ): Promise<void> {
    await this.call("post", "apple-music/write-failure", {
      data: { failure },
    });
  }

  /** False makes Apple Music behave like a server without its settings. */
  async setAppleMusicAvailable(available: boolean): Promise<void> {
    await this.call("post", "apple-music/available", { data: { available } });
  }

  /** The next Apple Music call fails as if Apple kept refusing the developer token. */
  async refuseAppleMusicDeveloperToken(): Promise<void> {
    await this.call("post", "apple-music/refuse-developer-token");
  }

  /** Makes YouTube playlist writes fail as if the daily quota ran out. */
  async setYoutubeQuotaExceeded(on: boolean): Promise<void> {
    await this.call("post", "youtube/quota-exceeded", { data: { on } });
  }

  /** Makes the YouTube fake refuse these video ids when added to a playlist. */
  async setYoutubeUnavailableVideos(ids: string[]): Promise<void> {
    await this.call("post", "youtube/unavailable-videos", { data: { ids } });
  }

  /** Stops YouTube item writes after `after` saved videos; `null` clears it. */
  async setYoutubeItemFailure(
    value: {
      after: number;
      failure: "quota-exceeded" | "unauthorized" | "not-found" | "error";
    } | null,
  ): Promise<void> {
    await this.call("post", "youtube/item-failure", { data: value ?? {} });
  }

  /** Runs one pass of the song details refresh job and waits for it. */
  async refreshSongDetails(): Promise<void> {
    await this.call("post", "song-details/refresh");
  }

  /** Adds or replaces a Spotify fake track; `removed` takes it off Spotify. */
  async setSpotifyTrack(track: {
    id: string;
    removed?: boolean;
    title?: string;
    artist?: string;
    durationMs?: number;
    albumArtUrl?: string | null;
  }): Promise<void> {
    await this.call("post", "spotify/tracks", { data: track });
  }

  /** Makes Spotify track lookups fail as rate limited. */
  async setSpotifyLookupFailure(value: {
    on?: boolean;
    retryAfterSeconds?: number;
  }): Promise<void> {
    await this.call("post", "spotify/lookup-failure", { data: value });
  }

  /** Sets a YouTube fake video's length; `removed` takes it off YouTube. */
  async setYoutubeVideo(video: {
    videoId: string;
    removed?: boolean;
    durationSeconds?: number;
  }): Promise<void> {
    await this.call("post", "youtube/videos", { data: video });
  }

  /** Makes YouTube length reads fail as an upstream error. */
  async setYoutubeLengthFailure(on: boolean): Promise<void> {
    await this.call("post", "youtube/length-failure", { data: { on } });
  }

  /** Seeds the MusicLink fake with platform links for a source URL. */
  async seedMusicLink(
    sourceUrl: string,
    links: Record<string, string>,
  ): Promise<void> {
    await this.call("post", "musiclink/seed", { data: { sourceUrl, links } });
  }

  /** Makes the MusicLink fake fail every lookup, optionally with a Retry-After. */
  async failSuggestions(failing: {
    musiclink?: boolean;
    retryAfterSeconds?: number;
  }): Promise<void> {
    await this.call("post", "suggestions/failing", { data: failing });
  }

  /** Searches and tab fetches the Ultimate Guitar fake received since reset. */
  async ugCalls(): Promise<{ searches: string[]; fetches: string[] }> {
    return this.call("get", "ug/calls");
  }

  /** Lookups the MusicLink fake received since the last reset. */
  async suggestionCalls(): Promise<{ musiclink: string[] }> {
    return this.call("get", "suggestions/calls");
  }

  /** Ages the cached link row for a source URL by N days; false when none exists. */
  async ageLinkCache(sourceUrl: string, days: number): Promise<boolean> {
    const res = await this.call<{ aged: boolean }>("post", "suggestions/age", {
      data: { sourceUrl, days },
    });
    return res.aged;
  }

  /** Drops the in-memory suggestion layer so the next lookup reads the table. */
  async clearSuggestionMemory(): Promise<void> {
    await this.call("post", "suggestions/clear-memory");
  }

  /** The stored link-cache row for a source URL, or null. */
  async linkCacheRow(
    sourceUrl: string,
  ): Promise<{ links: Record<string, string>; fetchedAt: string } | null> {
    const res = await this.call<{
      row: { links: Record<string, string>; fetchedAt: string } | null;
    }>("get", "suggestions/cache-row", { params: { sourceUrl } });
    return res.row;
  }

  /** Changes the Songsterr fake's behavior, or the configured refresh token ("" unsets it). */
  async setSongsterr(options: {
    mode?: "ok" | "failing" | "refusing";
    searchDelayMs?: number;
    refreshDelayMs?: number;
    rejectSearches?: number;
    refreshToken?: string;
  }): Promise<void> {
    await this.call("post", "songsterr", { data: options });
  }

  /** Searches and token refreshes the Songsterr fake received since reset. */
  async songsterrCalls(): Promise<{ searches: string[]; refreshes: number }> {
    return this.call("get", "songsterr/calls");
  }

  /** Two token services ask for an access token at the same moment. */
  async concurrentSongsterrTokens(): Promise<(string | null)[]> {
    const res = await this.call<{ tokens: (string | null)[] }>(
      "post",
      "songsterr/concurrent-tokens",
    );
    return res.tokens;
  }
}
