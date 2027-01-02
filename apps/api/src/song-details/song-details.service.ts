import { Inject, Injectable, Logger, type OnModuleInit } from "@nestjs/common";
import {
  and,
  asc,
  eq,
  exists,
  isNotNull,
  isNull,
  lt,
  lte,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import {
  songFetchedDetails,
  songLinks,
  songRefreshPauses,
  songs,
  type Database,
  type FetchedSongDetails,
} from "@greenroom/db";
import { clock } from "../clock/clock.js";
import { DRIZZLE } from "../db/db.constants.js";
import {
  ProviderRateLimitError,
  SPOTIFY,
  YOUTUBE,
  type SpotifyAdapter,
  type SpotifyTrack,
  type YoutubeAdapter,
} from "../integrations/index.js";
import { JobsService } from "../jobs/index.js";
import {
  PROVIDER_FIELDS,
  REFRESH_EVERY_MS,
  RETRY_AFTER_ERROR_MS,
  SONG_PROVIDERS,
  YOUTUBE_MAX_AGE_MS,
  adoptFields,
  clipText,
  isYoutubeVideoId,
  pauseMs,
  planRefresh,
  providerSeconds,
  type SongProvider,
} from "./plan.js";
import { linkedIds, saveRecord } from "./record.js";

export const SONG_DETAILS_QUEUE = "songs-details-refresh";
const EVERY_TEN_MINUTES = "*/10 * * * *";
/** Spotify reads one track per request; videos.list takes 50 ids for one quota unit. */
const BATCH: Record<SongProvider, number> = { spotify: 20, youtube: 50 };
const EXPIRE_BATCH = 200;
const TEXT_MAX = 300;

interface Item {
  songId: string;
  externalId: string;
}

const trackDetails = (t: SpotifyTrack): FetchedSongDetails => ({
  title: clipText(t.title.trim(), TEXT_MAX) || null,
  artist: clipText(t.artists.join(", ").trim(), TEXT_MAX) || null,
  durationSeconds: providerSeconds(t.durationMs / 1000),
  imageUrl: t.albumArtUrl,
});

const message = (err: unknown) =>
  err instanceof Error ? err.message : String(err);

/**
 * Keeps provider-sourced song details current in small scheduled batches, and
 * deletes YouTube lengths that could not be refreshed in time.
 */
@Injectable()
export class SongDetailsService implements OnModuleInit {
  private readonly log = new Logger(SongDetailsService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(SPOTIFY) private readonly spotify: SpotifyAdapter,
    @Inject(YOUTUBE) private readonly youtube: YoutubeAdapter,
    private readonly jobs: JobsService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.register(SONG_DETAILS_QUEUE, () => this.run(), {
      queue: { retryLimit: 0, policy: "singleton" },
    });
    await (
      await this.jobs.start()
    ).schedule(SONG_DETAILS_QUEUE, EVERY_TEN_MINUTES);
  }

  /** One batch per provider, then the YouTube age limit. */
  async run(): Promise<void> {
    for (const provider of SONG_PROVIDERS) {
      try {
        await this.refresh(provider);
      } catch (err) {
        this.log.error(`${provider} refresh failed: ${message(err)}`);
      }
    }
    await this.expireYoutube();
  }

  private async refresh(provider: SongProvider): Promise<void> {
    const configured =
      provider === "spotify"
        ? this.spotify.tracksConfigured()
        : this.youtube.lengthsConfigured();
    if (!configured || (await this.paused(provider))) return;
    const items = await this.queue(provider);
    if (items.length === 0) return;
    if (provider === "spotify") await this.refreshSpotify(items);
    else await this.refreshYoutube(items);
  }

  private async refreshSpotify(items: Item[]): Promise<void> {
    const read = new Map<string, FetchedSongDetails | null>();
    for (const item of items) {
      let fresh = read.get(item.externalId);
      if (fresh === undefined) {
        try {
          const res = await this.spotify.getTrack(item.externalId);
          fresh = res.status === "ok" ? trackDetails(res.track) : null;
        } catch (err) {
          await this.defer("spotify", item);
          await this.pause("spotify", err);
          return;
        }
        read.set(item.externalId, fresh);
      }
      await this.attempt("spotify", item, () =>
        this.apply("spotify", item, fresh),
      );
    }
    await this.resume("spotify");
  }

  private async refreshYoutube(items: Item[]): Promise<void> {
    let lengths = new Map<string, number | null>();
    // A malformed id is never sent, so it cannot fail the other ids' request.
    const ids = [
      ...new Set(items.map((i) => i.externalId).filter(isYoutubeVideoId)),
    ];
    if (ids.length > 0) {
      try {
        lengths = await this.youtube.getVideoLengths(ids);
      } catch (err) {
        await this.pause("youtube", err);
        return;
      }
    }
    for (const item of items) {
      const sec = lengths.get(item.externalId);
      const fresh =
        sec === undefined ? null : { durationSeconds: providerSeconds(sec) };
      await this.attempt("youtube", item, () =>
        this.apply("youtube", item, fresh),
      );
    }
    await this.resume("youtube");
  }

  /** A write that fails is retried in a day, and the rest of the batch goes on. */
  private async attempt(
    provider: SongProvider,
    item: Item,
    write: () => Promise<unknown>,
  ): Promise<void> {
    try {
      await write();
    } catch (err) {
      this.log.error(
        `${provider} write failed songId=${item.songId}: ${message(err)}`,
      );
      await this.defer(provider, item).catch((e) =>
        this.log.error(`${provider} defer failed: ${message(e)}`),
      );
    }
  }

  /** Records due for a check, then linked songs that have no record yet. */
  private async queue(provider: SongProvider): Promise<Item[]> {
    const r = songFetchedDetails;
    const dueBefore = new Date(clock.now() - REFRESH_EVERY_MS);
    // A deleted song's YouTube length is still stored, so it stays under the age limit.
    const live = provider === "spotify" ? isNull(songs.deletedAt) : undefined;
    const items: Item[] = await this.db
      .select({ songId: r.songId, externalId: r.externalId })
      .from(r)
      .innerJoin(songs, eq(songs.id, r.songId))
      .where(
        and(
          eq(r.provider, provider),
          lte(r.checkedAt, dueBefore),
          or(sql`${r.details} <> '{}'::jsonb`, isNull(r.fetchedAt)),
          live,
        ),
      )
      .orderBy(asc(r.checkedAt))
      .limit(BATCH[provider]);
    if (items.length >= BATCH[provider]) return items;

    const column =
      provider === "spotify" ? songs.spotifyTrackId : songs.youtubeUrl;
    const unrecorded = await this.db
      .select()
      .from(songs)
      .where(
        and(
          notExists(
            this.db
              .select({ id: r.songId })
              .from(r)
              .where(and(eq(r.songId, songs.id), eq(r.provider, provider))),
          ),
          or(
            isNotNull(column),
            exists(
              this.db
                .select({ id: songLinks.id })
                .from(songLinks)
                .where(
                  and(
                    eq(songLinks.songId, songs.id),
                    sql`lower(btrim(${songLinks.label})) = ${provider}`,
                  ),
                ),
            ),
          ),
          live,
          // Only a stored length can have come from YouTube.
          provider === "youtube" ? isNotNull(songs.durationSeconds) : undefined,
        ),
      )
      .orderBy(asc(songs.createdAt))
      .limit(BATCH[provider] - items.length);
    for (const song of unrecorded) {
      const externalId = (await linkedIds(this.db, song))[provider];
      if (externalId) {
        items.push({ songId: song.id, externalId });
      } else {
        // No readable id: an empty record keeps the song out of later batches.
        const now = clock.date();
        await saveRecord(this.db, {
          songId: song.id,
          provider,
          externalId: "",
          details: {},
          fetchedAt: now,
          checkedAt: now,
        });
      }
    }
    return items;
  }

  /** Writes one provider read; null means the track or video is no longer listed. */
  private async apply(
    provider: SongProvider,
    { songId, externalId }: Item,
    fresh: FetchedSongDetails | null,
  ): Promise<void> {
    await this.db.transaction(async (tx) => {
      // The row lock orders this write against a concurrent hand edit.
      const [song] = await tx
        .select()
        .from(songs)
        .where(eq(songs.id, songId))
        .for("update");
      if (!song) return;
      const records = await tx
        .select()
        .from(songFetchedDetails)
        .where(eq(songFetchedDetails.songId, songId));
      const record = records.find((r) => r.provider === provider);
      if (record && record.externalId !== externalId) return;
      if (!record && (await linkedIds(tx, song))[provider] !== externalId) {
        return;
      }
      const now = clock.date();
      const base = { songId, provider, externalId, checkedAt: now };
      if (!fresh) {
        // The song and its details stay.
        await saveRecord(tx, {
          ...base,
          details: record?.details ?? {},
          fetchedAt: record?.fetchedAt ?? null,
          missing: true,
        });
        return;
      }
      let patch: FetchedSongDetails = {};
      let details: FetchedSongDetails;
      if (!record?.fetchedAt) {
        // A field has one source, so another provider's fields are not adopted.
        const taken = records.find((r) => r.provider !== provider)?.details;
        details = adoptFields(
          song,
          fresh,
          PROVIDER_FIELDS[provider].filter((f) => !(taken && f in taken)),
        );
      } else {
        ({ patch, details } = planRefresh(song, record.details, fresh));
      }
      if (Object.keys(patch).length > 0) {
        await tx
          .update(songs)
          .set({
            ...(patch as Partial<typeof songs.$inferInsert>),
            updatedAt: now,
          })
          .where(eq(songs.id, songId));
      }
      await saveRecord(tx, {
        ...base,
        details,
        fetchedAt: now,
        missing: false,
      });
    });
  }

  /**
   * Deletes lengths YouTube gave too long ago. A video that is no longer listed
   * is exempt, because a song keeps its details when its video disappears.
   */
  private async expireYoutube(): Promise<void> {
    const r = songFetchedDetails;
    const cutoff = new Date(clock.now() - YOUTUBE_MAX_AGE_MS);
    const stale = and(
      eq(r.provider, "youtube"),
      eq(r.missing, false),
      lt(r.fetchedAt, cutoff),
      sql`${r.details} ->> 'durationSeconds' is not null`,
    );
    // A deferred record sorts last, so failures never crowd out the others.
    const rows = await this.db
      .select({ songId: r.songId, externalId: r.externalId })
      .from(r)
      .where(stale)
      .orderBy(asc(r.checkedAt))
      .limit(EXPIRE_BATCH);
    for (const item of rows) {
      const { songId } = item;
      const expire = () =>
        this.db.transaction(async (tx) => {
          const [song] = await tx
            .select()
            .from(songs)
            .where(eq(songs.id, songId))
            .for("update");
          const [record] = await tx
            .select()
            .from(r)
            .where(and(eq(r.songId, songId), stale));
          if (!song || !record) return;
          const fetched =
            song.durationSeconds === record.details.durationSeconds;
          if (fetched) {
            await tx
              .update(songs)
              .set({ durationSeconds: null, updatedAt: clock.date() })
              .where(eq(songs.id, songId));
          }
          // A null stays claimed only while the video is linked, so a later read
          // restores the length there and never brings back another video's.
          const restorable =
            fetched &&
            (await linkedIds(tx, song)).youtube === record.externalId;
          await saveRecord(tx, {
            ...record,
            details: restorable ? { durationSeconds: null } : {},
          });
        });
      await this.attempt("youtube", item, expire);
    }
  }

  private async defer(provider: SongProvider, item: Item): Promise<void> {
    const checkedAt = new Date(
      clock.now() - REFRESH_EVERY_MS + RETRY_AFTER_ERROR_MS,
    );
    await this.db
      .insert(songFetchedDetails)
      .values({ ...item, provider, details: {}, checkedAt })
      .onConflictDoUpdate({
        target: [songFetchedDetails.songId, songFetchedDetails.provider],
        set: { checkedAt },
      });
  }

  private async paused(provider: SongProvider): Promise<boolean> {
    const [row] = await this.db
      .select()
      .from(songRefreshPauses)
      .where(eq(songRefreshPauses.provider, provider));
    return !!row && row.pausedUntil.getTime() > clock.now();
  }

  private async pause(provider: SongProvider, err: unknown): Promise<void> {
    const [row] = await this.db
      .select()
      .from(songRefreshPauses)
      .where(eq(songRefreshPauses.provider, provider));
    const failures = (row?.failures ?? 0) + 1;
    const wait = pauseMs(
      failures,
      err instanceof ProviderRateLimitError ? err.retryAfterSeconds : 0,
    );
    const value = {
      provider,
      failures,
      pausedUntil: new Date(clock.now() + wait),
    };
    await this.db
      .insert(songRefreshPauses)
      .values(value)
      .onConflictDoUpdate({ target: songRefreshPauses.provider, set: value });
    this.log.warn(
      `${provider} refresh paused ${Math.round(wait / 1000)}s after ${failures} failure(s): ${message(err)}`,
    );
  }

  private async resume(provider: SongProvider): Promise<void> {
    await this.db
      .delete(songRefreshPauses)
      .where(eq(songRefreshPauses.provider, provider));
  }
}
