import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, desc, eq, ilike, isNull, or, sql } from "drizzle-orm";
import {
  gigSetlists,
  gigs,
  setlistItems,
  setlists,
  songs,
  type Database,
} from "@greenroom/db";
import {
  SETLIST_ERROR_CODES,
  type AddSongToSetlist,
  type CopySetlist,
  type AppleMusicExportResult,
  type ExportResult,
  type YoutubeExportResult,
  type GigHistoryEntry,
  type GigHistoryQuery,
  type GigSetlist,
  type SetlistDetail,
  type SongAddedToSetlist,
} from "@greenroom/shared";
import { DRIZZLE } from "../db/db.constants.js";
import { AppleMusicExportService } from "../songs/apple-music-export.service.js";
import { ExportService } from "../songs/export.service.js";
import { YoutubeExportService } from "../songs/youtube-export.service.js";
import { SongsService } from "../songs/songs.service.js";
import {
  appendSongs,
  assertBandSongs,
  copyItems,
  detachFollowers,
  hasFollowers,
  linkItems,
  liveItems,
  lockSetlist,
  readSetlist,
  replaceItems,
  setlistLinkedError,
  unlinkSetlist,
  type Tx,
} from "./items.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const invalidLink = (message: string) =>
  new BadRequestException({
    code: SETLIST_ERROR_CODES.invalidSetlistLink,
    message,
  });

@Injectable()
export class SetlistsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly songsService: SongsService,
    private readonly exporter: ExportService,
    private readonly youtubeExporter: YoutubeExportService,
    private readonly appleMusicExporter: AppleMusicExportService,
  ) {}

  /** Exports the setlist's songs, in setlist order, to a new Spotify playlist. */
  async exportToSpotify(
    userId: string,
    bandId: string,
    setlistId: string,
    name: string,
  ): Promise<ExportResult> {
    const detail = await this.get(bandId, setlistId);
    return this.exporter.exportSongs(
      userId,
      name,
      detail.items.map((i) => ({
        id: i.songId,
        title: i.title,
        spotifyTrackId: i.spotifyTrackId,
      })),
    );
  }

  /** Saves the setlist's songs, in setlist order, as a playlist in the user's YouTube account. */
  async exportToYoutube(
    userId: string,
    bandId: string,
    setlistId: string,
    name: string,
  ): Promise<YoutubeExportResult> {
    const detail = await this.get(bandId, setlistId);
    return this.youtubeExporter.exportSongs(
      userId,
      name,
      detail.items.map((i) => ({
        id: i.songId,
        title: i.title,
        youtubeUrl: i.youtubeUrl,
        youtubeMusicUrl: i.youtubeMusicUrl,
      })),
    );
  }

  /** Saves the setlist's songs, in setlist order, as a playlist in the user's Apple Music library. */
  async exportToAppleMusic(
    userId: string,
    bandId: string,
    setlistId: string,
    name: string,
  ): Promise<AppleMusicExportResult> {
    const detail = await this.get(bandId, setlistId);
    return this.appleMusicExporter.exportSongs(
      userId,
      name,
      detail.items.map((i) => ({
        id: i.songId,
        title: i.title,
        artist: i.artist,
        durationSeconds: i.durationSeconds,
        spotifyTrackId: i.spotifyTrackId,
        youtubeUrl: i.youtubeUrl,
      })),
    );
  }

  /** The setlist or a 404 when the id is unknown or belongs to another band. */
  async get(bandId: string, setlistId: string): Promise<SetlistDetail> {
    if (!UUID_RE.test(setlistId))
      throw new NotFoundException("Setlist not found");
    const detail = await readSetlist(this.db, bandId, setlistId);
    if (!detail) throw new NotFoundException("Setlist not found");
    return detail;
  }

  /**
   * Runs an edit under a row lock and returns the fresh setlist. A linked
   * setlist is unlinked first (only with `unlink`); an edit that empties a link
   * source leaves its followers with the songs it had.
   */
  private async edit(
    bandId: string,
    setlistId: string,
    unlink: boolean | undefined,
    fn: (tx: Tx) => Promise<void>,
  ): Promise<SetlistDetail> {
    await this.get(bandId, setlistId);
    return this.db.transaction(async (tx) => {
      if (await lockSetlist(tx, setlistId)) {
        if (!unlink) throw setlistLinkedError();
        await unlinkSetlist(tx, setlistId);
      }
      const before = (await hasFollowers(tx, setlistId))
        ? (await liveItems(tx, setlistId)).map((i) => i.songId)
        : [];
      await fn(tx);
      if (before.length > 0 && (await liveItems(tx, setlistId)).length === 0) {
        await detachFollowers(tx, setlistId, before);
      }
      return (await readSetlist(tx, bandId, setlistId))!;
    });
  }

  async replace(
    bandId: string,
    setlistId: string,
    songIds: string[],
    unlink?: boolean,
  ): Promise<SetlistDetail> {
    if (new Set(songIds).size !== songIds.length) {
      throw new BadRequestException({
        code: SETLIST_ERROR_CODES.duplicateSongInSetlist,
        message: "A song can appear in a setlist only once",
      });
    }
    await assertBandSongs(this.db, bandId, songIds);
    return this.edit(bandId, setlistId, unlink, (tx) =>
      replaceItems(tx, setlistId, songIds),
    );
  }

  /** Appends a song; a song already in the setlist is left where it is. */
  async append(
    bandId: string,
    setlistId: string,
    songId: string,
    unlink?: boolean,
  ): Promise<SetlistDetail> {
    await assertBandSongs(this.db, bandId, [songId]);
    return this.edit(bandId, setlistId, unlink, (tx) =>
      appendSongs(tx, setlistId, [songId]),
    );
  }

  /** Removes a song; removing one that is not in the setlist changes nothing. */
  async removeSong(
    bandId: string,
    setlistId: string,
    songId: string,
    unlink?: boolean,
  ): Promise<SetlistDetail> {
    return this.edit(bandId, setlistId, unlink, async (tx) => {
      if (!UUID_RE.test(songId)) return;
      await tx
        .delete(setlistItems)
        .where(
          and(
            eq(setlistItems.setlistId, setlistId),
            eq(setlistItems.songId, songId),
          ),
        );
    });
  }

  async copyFrom(
    bandId: string,
    setlistId: string,
    body: CopySetlist,
  ): Promise<SetlistDetail> {
    if (body.sourceSetlistId === setlistId) {
      throw new BadRequestException("Cannot copy a setlist onto itself");
    }
    await this.get(bandId, body.sourceSetlistId);
    const { mode } = body;
    if (mode === "link") {
      return this.link(bandId, setlistId, body.sourceSetlistId);
    }
    return this.edit(bandId, setlistId, body.unlink, (tx) =>
      copyItems(tx, body.sourceSetlistId, setlistId, mode),
    );
  }

  /**
   * Makes the setlist follow a gig's setlist. Sources are gig setlists and
   * targets are not, so links are one level deep and cannot cycle.
   */
  private async link(
    bandId: string,
    setlistId: string,
    sourceId: string,
  ): Promise<SetlistDetail> {
    await this.get(bandId, setlistId);
    // Whether a setlist belongs to a gig never changes, so no lock is needed.
    if (!(await this.gigOf(this.db, sourceId))) {
      throw invalidLink("Only a gig's setlist can be linked to");
    }
    if (await this.gigOf(this.db, setlistId)) {
      throw invalidLink("A gig's setlist cannot be linked");
    }
    return this.db.transaction(async (tx) => {
      // Source before target, the order every link-aware writer locks in.
      const sourceLink = await lockSetlist(tx, sourceId);
      await lockSetlist(tx, setlistId);
      if (sourceLink || (await hasFollowers(tx, setlistId))) {
        throw invalidLink("Linked setlists cannot be chained");
      }
      if ((await this.gigOf(tx, sourceId))?.deletedAt) {
        throw invalidLink("That gig was deleted");
      }
      if ((await liveItems(tx, sourceId)).length === 0) {
        throw invalidLink("That gig's setlist has no songs");
      }
      await linkItems(tx, sourceId, setlistId);
      return (await readSetlist(tx, bandId, setlistId))!;
    });
  }

  /** The gig that owns a setlist, soft-deleted ones included. */
  private async gigOf(
    db: Database | Tx,
    setlistId: string,
  ): Promise<{ deletedAt: Date | null } | undefined> {
    const [row] = await db
      .select({ deletedAt: gigs.deletedAt })
      .from(gigSetlists)
      .innerJoin(gigs, eq(gigs.id, gigSetlists.gigId))
      .where(eq(gigSetlists.setlistId, setlistId));
    return row;
  }

  /** Creates the song (same rules as the library) and appends it to the setlist. */
  async addNewSong(
    bandId: string,
    setlistId: string,
    body: AddSongToSetlist,
  ): Promise<SongAddedToSetlist> {
    const { unlink, ...input } = body;
    // Checked before creating the song so a refused request leaves the library alone.
    const { linkedTo } = await this.get(bandId, setlistId);
    if (linkedTo && !unlink) throw setlistLinkedError();
    const song = await this.songsService.create(bandId, input);
    const setlist = await this.edit(bandId, setlistId, unlink, (tx) =>
      appendSongs(tx, setlistId, [song.id]),
    );
    return { song, setlist };
  }

  // ---- gigs ----

  /** The gig's setlist, created empty on first access. */
  async forGig(bandId: string, gigId: string): Promise<GigSetlist> {
    if (!UUID_RE.test(gigId)) throw new NotFoundException("Gig not found");
    const [gig] = await this.db
      .select({ id: gigs.id })
      .from(gigs)
      .where(
        and(
          eq(gigs.id, gigId),
          eq(gigs.bandId, bandId),
          isNull(gigs.deletedAt),
        ),
      );
    if (!gig) throw new NotFoundException("Gig not found");

    const setlistId = await this.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ setlistId: gigSetlists.setlistId })
        .from(gigSetlists)
        .where(eq(gigSetlists.gigId, gigId));
      if (existing) return existing.setlistId;
      const [sl] = await tx.insert(setlists).values({ bandId }).returning();
      const claimed = await tx
        .insert(gigSetlists)
        .values({ bandId, gigId, setlistId: sl!.id })
        .onConflictDoNothing()
        .returning();
      if (claimed.length > 0) return sl!.id;
      // A concurrent request created it first; drop ours and use theirs.
      await tx.delete(setlists).where(eq(setlists.id, sl!.id));
      const [winner] = await tx
        .select({ setlistId: gigSetlists.setlistId })
        .from(gigSetlists)
        .where(eq(gigSetlists.gigId, gigId));
      return winner!.setlistId;
    });
    return { ...(await this.get(bandId, setlistId)), gigId };
  }

  /** Gigs, past or upcoming, whose setlist has songs, newest first. */
  async gigHistory(
    bandId: string,
    query: GigHistoryQuery,
  ): Promise<GigHistoryEntry[]> {
    const text = query.q
      ? `%${query.q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
      : null;
    const songCount = sql<number>`count(${setlistItems.id})`.mapWith(Number);
    const rows = await this.db
      .select({
        gigId: gigs.id,
        title: gigs.title,
        venueName: gigs.venueName,
        date: gigs.date,
        setlistId: gigSetlists.setlistId,
        songCount,
      })
      .from(gigs)
      .innerJoin(gigSetlists, eq(gigSetlists.gigId, gigs.id))
      .innerJoin(
        setlistItems,
        eq(setlistItems.setlistId, gigSetlists.setlistId),
      )
      .innerJoin(
        songs,
        and(eq(songs.id, setlistItems.songId), isNull(songs.deletedAt)),
      )
      .where(
        and(
          eq(gigs.bandId, bandId),
          isNull(gigs.deletedAt),
          text
            ? or(ilike(gigs.title, text), ilike(gigs.venueName, text))
            : undefined,
        ),
      )
      .groupBy(gigs.id, gigSetlists.setlistId)
      .orderBy(desc(gigs.date), desc(gigs.startsAt), desc(gigs.id))
      .limit(query.limit);
    return rows;
  }
}
