import { Inject, Injectable, Logger, NotFoundException } from "@nestjs/common";
import { and, eq, isNull, sql } from "drizzle-orm";
import {
  songs,
  songsterrSearchCache,
  songsterrSearchDays,
  songsterrToken,
  type Database,
} from "@greenroom/db";
import type { SongsterrVersions } from "@greenroom/shared";
import { clock } from "../clock/clock.js";
import { DRIZZLE } from "../db/db.constants.js";
import {
  SONGSTERR,
  SongsterrRefusedError,
  SongsterrUnauthorizedError,
  type SongsterrAdapter,
  type SongsterrResult,
} from "../integrations/index.js";
import { normalizeText, titleArtistKey } from "../songs/song-match.js";
import { SongsterrTokenService } from "./songsterr-token.service.js";
import { songsterrConfig, type SongsterrConfig } from "./songsterr.config.js";
import { matchVersions } from "./songsterr.match.js";

const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const PAUSE_SECONDS = 60 * 60;
const MAX_PAUSE_SECONDS = 24 * 60 * 60;
const FAILURE_BACKOFF_MS = 60_000;
const MAX_FAILED_KEYS = 500;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const log = new Logger("Songsterr");

/** Songsterr links for one song. Any lookup failure yields no links. */
@Injectable()
export class SongsterrService {
  private readonly inFlight = new Map<string, Promise<SongsterrResult[]>>();
  private readonly failedAt = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(SONGSTERR) private readonly songsterr: SongsterrAdapter,
    private readonly tokens: SongsterrTokenService,
  ) {}

  async versions(bandId: string, songId: string): Promise<SongsterrVersions> {
    const song = await this.requireSong(bandId, songId);
    const config = this.configFor(bandId);
    if (!config || !normalizeText(song.title)) return { versions: [] };
    try {
      const results = await this.results(song.title, song.artist, config);
      return { versions: matchVersions(results, song.title, song.artist) };
    } catch (err) {
      // Only the name: a database error message carries its query parameters.
      log.warn(`lookup failed: ${err instanceof Error ? err.name : "unknown"}`);
      return { versions: [] };
    }
  }

  /** Test control: forgets recent failures. */
  reset(): void {
    this.failedAt.clear();
  }

  /** The one place that decides whether a band gets lookups; null means it does not. */
  private configFor(bandId: string): SongsterrConfig | null {
    void bandId;
    return songsterrConfig();
  }

  private results(
    title: string,
    artist: string | null,
    config: SongsterrConfig,
  ): Promise<SongsterrResult[]> {
    const key = titleArtistKey(title, artist);
    let running = this.inFlight.get(key);
    if (!running) {
      running = this.lookup(
        key,
        `${title} ${artist ?? ""}`.trim(),
        config,
      ).finally(() => this.inFlight.delete(key));
      this.inFlight.set(key, running);
    }
    return running;
  }

  /** Cache first; failures are never cached. */
  private async lookup(
    key: string,
    query: string,
    config: SongsterrConfig,
  ): Promise<SongsterrResult[]> {
    const [cached] = await this.db
      .select()
      .from(songsterrSearchCache)
      .where(eq(songsterrSearchCache.queryKey, key));
    if (cached && clock.now() - cached.fetchedAt.getTime() < CACHE_TTL_MS) {
      return cached.results;
    }
    const failed = this.failedAt.get(key);
    if (failed !== undefined && clock.now() - failed < FAILURE_BACKOFF_MS) {
      return [];
    }
    if (await this.paused()) return [];
    let results: SongsterrResult[] | null;
    try {
      results = await this.search(query, config);
    } catch (err) {
      if (err instanceof SongsterrRefusedError) {
        await this.refused(err);
        return [];
      }
      if (this.failedAt.size >= MAX_FAILED_KEYS) this.failedAt.clear();
      this.failedAt.set(key, clock.now());
      throw err;
    }
    if (!results) return [];
    const values = { results, fetchedAt: clock.date() };
    await this.db
      .insert(songsterrSearchCache)
      .values({ queryKey: key, ...values })
      .onConflictDoUpdate({
        target: songsterrSearchCache.queryKey,
        set: values,
      });
    return results;
  }

  /** Null when there is no usable sign-in. */
  private async search(
    query: string,
    config: SongsterrConfig,
  ): Promise<SongsterrResult[] | null> {
    const token = await this.tokens.accessToken(config);
    if (!token) return null;
    await this.count("searches");
    try {
      return await this.songsterr.search(token, query);
    } catch (err) {
      if (!(err instanceof SongsterrUnauthorizedError)) throw err;
      const renewed = await this.tokens.accessToken(config, token);
      return renewed ? this.songsterr.search(renewed, query) : null;
    }
  }

  private async paused(): Promise<boolean> {
    const [row] = await this.db
      .select({ until: songsterrToken.pausedUntil })
      .from(songsterrToken);
    return !!row?.until && row.until.getTime() > clock.now();
  }

  private async refused(err: SongsterrRefusedError): Promise<void> {
    const seconds = Math.min(
      err.retryAfterSeconds || PAUSE_SECONDS,
      MAX_PAUSE_SECONDS,
    );
    await this.db
      .update(songsterrToken)
      .set({ pausedUntil: new Date(clock.now() + seconds * 1000) });
    const day = await this.count("refused");
    log.warn(
      `search refused after ${day.searches} searches today, pausing ${seconds}s: ${err.message}`,
    );
  }

  private async count(
    column: "searches" | "refused",
  ): Promise<{ searches: number }> {
    const [row] = await this.db
      .insert(songsterrSearchDays)
      .values({ day: clock.date().toISOString().slice(0, 10), [column]: 1 })
      .onConflictDoUpdate({
        target: songsterrSearchDays.day,
        set: { [column]: sql`${songsterrSearchDays[column]} + 1` },
      })
      .returning({ searches: songsterrSearchDays.searches });
    return row!;
  }

  private async requireSong(
    bandId: string,
    songId: string,
  ): Promise<{ title: string; artist: string | null }> {
    const [song] = UUID_RE.test(songId)
      ? await this.db
          .select({ title: songs.title, artist: songs.artist })
          .from(songs)
          .where(
            and(
              eq(songs.id, songId),
              eq(songs.bandId, bandId),
              isNull(songs.deletedAt),
            ),
          )
      : [];
    if (!song) throw new NotFoundException("Song not found");
    return song;
  }
}
