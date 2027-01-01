import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import {
  songLinks,
  songs,
  songTabChoices,
  songsterrSearchCache,
  songsterrSearchDays,
  songsterrToken,
  type Database,
} from "@greenroom/db";
import {
  SONGSTERR_INVALID_LINK,
  songsterrTabUrl,
  type SongsterrLink,
  type SongsterrVersions,
} from "@greenroom/shared";
import { ThirdPartyLookupsService } from "../bands/index.js";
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

/** The Songsterr link of a song and the versions to pick from. A failed lookup yields none. */
@Injectable()
export class SongsterrService {
  private readonly inFlight = new Map<string, Promise<SongsterrResult[]>>();
  private readonly failedAt = new Map<string, number>();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(SONGSTERR) private readonly songsterr: SongsterrAdapter,
    private readonly tokens: SongsterrTokenService,
    private readonly lookups: ThirdPartyLookupsService,
  ) {}

  /**
   * The chosen link, else a Songsterr reference on the song, else the best match.
   * Only the last one searches, and nothing but an explicit pick is saved.
   */
  async link(bandId: string, songId: string): Promise<SongsterrLink> {
    const song = await this.requireSong(bandId, songId);
    const config = await this.configFor(bandId);
    const enabled = !!config;
    const [choice] = await this.db
      .select()
      .from(songTabChoices)
      .where(eq(songTabChoices.songId, songId));
    if (choice) {
      const { url, title, custom } = choice;
      return { enabled, current: { url, title }, custom };
    }
    const reference = await this.referenceLink(songId);
    if (reference) {
      const current = { url: reference, title: null };
      return { enabled, current, custom: false };
    }
    const [best] = await this.matches(song, config);
    const current = best ? { url: best.url, title: best.title } : null;
    return { enabled, current, custom: false };
  }

  async versions(bandId: string, songId: string): Promise<SongsterrVersions> {
    const song = await this.requireSong(bandId, songId);
    const config = await this.configFor(bandId);
    return { versions: await this.matches(song, config) };
  }

  /** Saves a picked or pasted tab link. The link is validated and never fetched. */
  async choose(
    bandId: string,
    songId: string,
    raw: string,
  ): Promise<SongsterrLink> {
    const song = await this.requireSong(bandId, songId);
    const url = songsterrTabUrl(raw);
    if (!url) {
      throw new BadRequestException({
        code: SONGSTERR_INVALID_LINK,
        message: "That is not a Songsterr tab link",
      });
    }
    // Title and badges come from our own cached search, never from the client.
    const known = matchVersions(
      await this.cached(titleArtistKey(song.title, song.artist)),
      song.title,
      song.artist,
    ).find((v) => songsterrTabUrl(v.url) === url);
    const values = {
      url,
      title: known?.title ?? null,
      guitar: known?.guitar ?? false,
      bass: known?.bass ?? false,
      custom: !known,
    };
    await this.db
      .insert(songTabChoices)
      .values({ songId, ...values })
      .onConflictDoUpdate({ target: songTabChoices.songId, set: values });
    return {
      enabled: !!(await this.configFor(bandId)),
      current: { url, title: values.title },
      custom: values.custom,
    };
  }

  /** Test control: forgets recent failures. */
  reset(): void {
    this.failedAt.clear();
  }

  /** The one place that decides whether a band gets lookups; null means it does not. */
  private async configFor(bandId: string): Promise<SongsterrConfig | null> {
    if (!(await this.lookups.allowed(bandId))) return null;
    return songsterrConfig();
  }

  private async matches(
    song: { title: string; artist: string | null },
    config: SongsterrConfig | null,
  ) {
    if (!config || !normalizeText(song.title)) return [];
    try {
      const results = await this.results(song.title, song.artist, config);
      return matchVersions(results, song.title, song.artist);
    } catch (err) {
      // Only the name: a database error message carries its query parameters.
      log.warn(`lookup failed: ${err instanceof Error ? err.name : "unknown"}`);
      return [];
    }
  }

  private async referenceLink(songId: string): Promise<string | null> {
    const rows = await this.db
      .select({ value: songLinks.value })
      .from(songLinks)
      .where(eq(songLinks.songId, songId))
      .orderBy(asc(songLinks.position));
    for (const row of rows) {
      const url = songsterrTabUrl(row.value);
      if (url) return url;
    }
    return null;
  }

  private async cached(key: string): Promise<SongsterrResult[]> {
    const [row] = await this.db
      .select()
      .from(songsterrSearchCache)
      .where(eq(songsterrSearchCache.queryKey, key));
    return row?.results ?? [];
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
