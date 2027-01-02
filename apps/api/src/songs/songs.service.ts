import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  and,
  asc,
  desc,
  eq,
  ilike,
  inArray,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import {
  gigSetlists,
  gigs,
  practiceOccurrenceOverrides,
  practiceSeries,
  practiceSetlistAssignments,
  setlistItems,
  setlists,
  songLinks,
  songs,
  type Database,
} from "@greenroom/db";
import {
  SONG_ERROR_CODES,
  deriveSpotifyTrackId,
  deriveYoutubeUrl,
  findMagicReference,
  isSpotifyShortLink,
  spotifyTrackUrl,
  validateMagicReferenceValue,
  type CreateSong,
  type DeletedSong,
  type ListSongsQuery,
  type Reference,
  type ReferenceTag,
  type ReferenceInput,
  type SongCreated,
  type SongDetail,
  type SongSummary,
  type UpdateSong,
  type UsedIn,
  youtubeReferenceUrl,
} from "@greenroom/shared";
import { DRIZZLE } from "../db/db.constants.js";
import { resolveAssignment } from "../events/assignment.js";
import { expandSeries } from "../events/occurrences.js";
import { detachBeforeSongDelete } from "../setlists/items.js";
import {
  SPOTIFY,
  YOUTUBE,
  type SpotifyAdapter,
  type YoutubeAdapter,
  parseYoutubeId,
} from "../integrations/index.js";
import {
  lengthFromOtherVideo,
  recordCreated,
  recordEdit,
  songLinkState,
} from "../song-details/record.js";
import {
  linksFromReferences,
  referenceLinks,
  type ReferenceLinks,
} from "./reference-links.js";
import { SongIndex } from "./song-match.js";
import { clock } from "../clock/clock.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type SongRow = typeof songs.$inferSelect;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, "\\$&");

/**
 * Canonicalizes magic-key labels and requires a provider link for them. Rows
 * identical to a stored (label, value) pair are not re-validated, so legacy
 * rows never block unrelated edits.
 */
function normalizeReferences(
  refs: ReferenceInput[],
  stored: ReferenceInput[],
): ReferenceInput[] {
  const unchanged = new Set(stored.map((r) => `${r.label}\u0000${r.value}`));
  return refs.map((r, i) => {
    const magic = findMagicReference(r.label);
    if (!magic) return r;
    if (
      !unchanged.has(`${r.label}\u0000${r.value}`) &&
      !validateMagicReferenceValue(magic, r.value)
    ) {
      throw new BadRequestException(
        `Reference row ${i + 1} (${magic.label}) must be an https link on ${magic.hosts.join(", ")}`,
      );
    }
    return { label: magic.label, value: r.value };
  });
}

@Injectable()
export class SongsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(YOUTUBE) private readonly youtube: YoutubeAdapter,
    @Inject(SPOTIFY) private readonly spotify: SpotifyAdapter,
  ) {}

  // ---- list ----

  async list(bandId: string, query: ListSongsQuery): Promise<SongSummary[]> {
    // Single-table selects render interpolated columns unqualified, so the
    // correlated subqueries are written with explicit table names.
    const setlistCount = sql<number>`(
      select count(distinct s.id)::int
      from setlist_items si
      join setlists s
        on s.id = si.setlist_id or s.linked_to_setlist_id = si.setlist_id
      where si.song_id = songs.id
    )`;
    const lastPlayed = sql<string | null>`(
      select max(g.date)::text
      from setlist_items si
      join gig_setlists gs on gs.setlist_id = si.setlist_id
      join gigs g on g.id = gs.gig_id
      where si.song_id = songs.id
        and g.deleted_at is null
        and g.date <= current_date
    )`;

    const q = query.q?.trim();
    const where = and(
      eq(songs.bandId, bandId),
      isNull(songs.deletedAt),
      q
        ? or(
            ilike(songs.title, `%${escapeLike(q)}%`),
            ilike(songs.artist, `%${escapeLike(q)}%`),
          )
        : undefined,
    );

    const byTitle = [sql`lower(${songs.title}) asc`, asc(songs.id)];
    const order = {
      recent: [desc(songs.createdAt), desc(songs.id)],
      title: byTitle,
      artist: [sql`lower(${songs.artist}) asc nulls last`, ...byTitle],
      lastPlayed: [sql`"last_played" desc nulls last`, ...byTitle],
      mostPlayed: [sql`"setlist_count" desc`, ...byTitle],
    }[query.sort ?? "recent"];

    const rows = await this.db
      .select({
        song: songs,
        setlistCount: setlistCount.as("setlist_count"),
        lastPlayedDate: lastPlayed.as("last_played"),
      })
      .from(songs)
      .where(where)
      .orderBy(...order);
    const links = await referenceLinks(
      this.db,
      rows.map((r) => r.song),
    );
    return rows.map((r) => ({
      ...this.summary(r.song),
      ...links.get(r.song.id)!,
      setlistCount: r.setlistCount,
      lastPlayedDate: r.lastPlayedDate,
    }));
  }

  // ---- read ----

  /** Distinct reference labels (case-insensitive) across live songs, most used first. */
  async referenceTags(bandId: string): Promise<ReferenceTag[]> {
    const lower = sql<string>`lower(${songLinks.label})`;
    const rows = await this.db
      .select({
        label: sql<string>`min(${songLinks.label})`,
        count: sql<number>`count(distinct ${songLinks.songId})::int`,
      })
      .from(songLinks)
      .innerJoin(songs, eq(songs.id, songLinks.songId))
      .where(and(eq(songs.bandId, bandId), isNull(songs.deletedAt)))
      .groupBy(lower)
      .orderBy(desc(sql`count(distinct ${songLinks.songId})`), asc(lower));
    return rows;
  }

  async get(bandId: string, songId: string): Promise<SongDetail> {
    const song = await this.findRow(this.db, bandId, songId);
    return this.detail(song);
  }

  // ---- create ----

  async create(bandId: string, input: CreateSong): Promise<SongCreated> {
    const references = await this.resolveSpotifyShortLink(
      normalizeReferences(input.references ?? [], []),
    );
    if (!input.force) {
      const existing = await this.findDuplicate(bandId, {
        title: input.title,
        artist: input.artist,
        spotifyTrackId: deriveSpotifyTrackId(references, input.spotifyTrackId),
      });
      if (existing) {
        throw new ConflictException({
          code: SONG_ERROR_CODES.duplicateSong,
          message: "Already in your library",
          songId: existing,
        });
      }
    }
    const youtubeUrl = youtubeReferenceUrl(references) ?? input.youtubeUrl;
    // A length claimed from another video than the linked one is looked up again.
    const videoId = parseYoutubeId(youtubeUrl ?? "");
    const otherVideo =
      input.fetched?.provider === "youtube" &&
      input.fetched.fields.includes("durationSeconds") &&
      videoId !== null &&
      input.fetched.externalId !== videoId;
    const givenSeconds = otherVideo ? null : (input.durationSeconds ?? null);
    const durationSeconds =
      givenSeconds ?? (await this.youtubeDuration(youtubeUrl));
    const row = await this.db.transaction(async (tx) => {
      const [created] = await tx
        .insert(songs)
        .values({
          bandId,
          title: input.title,
          artist: input.artist ?? null,
          durationSeconds,
          notes: input.notes ?? null,
          imageUrl: input.imageUrl ?? null,
          spotifyTrackId: input.spotifyTrackId ?? null,
          youtubeUrl: input.youtubeUrl ?? null,
        })
        .returning();
      await this.insertReferences(tx, created!.id, references);
      await recordCreated(
        tx,
        created!,
        input.fetched,
        givenSeconds === null && videoId !== null,
      );
      return created!;
    });
    return this.detail(row);
  }

  // ---- update ----

  async update(
    bandId: string,
    songId: string,
    input: UpdateSong,
  ): Promise<SongDetail> {
    const existing = await this.findRow(this.db, bandId, songId);
    const { references: rawRefs, ...fields } = input;
    const stored = rawRefs
      ? await this.db
          .select({ label: songLinks.label, value: songLinks.value })
          .from(songLinks)
          .where(eq(songLinks.songId, songId))
          .orderBy(asc(songLinks.position), asc(songLinks.id))
      : [];
    const references = rawRefs
      ? await this.resolveSpotifyShortLink(normalizeReferences(rawRefs, stored))
      : undefined;
    const linked = await songLinkState(this.db, existing);
    // A length fetched from the previous video follows the link to the new one.
    const dropsYoutube =
      !!references &&
      !!youtubeReferenceUrl(linked.refs) &&
      !youtubeReferenceUrl(references) &&
      fields.youtubeUrl === undefined;
    const nextUrl = dropsYoutube
      ? null
      : deriveYoutubeUrl(
          references ?? linked.refs,
          fields.youtubeUrl === undefined
            ? existing.youtubeUrl
            : fields.youtubeUrl,
        );
    const nextVideo = parseYoutubeId(nextUrl ?? "");
    let filledLength = false;
    if (
      nextVideo &&
      (fields.durationSeconds === undefined ||
        fields.durationSeconds === existing.durationSeconds) &&
      (await lengthFromOtherVideo(this.db, existing, nextVideo))
    ) {
      fields.durationSeconds = await this.youtubeDuration(nextUrl);
      filledLength = true;
    }
    // An added or changed YouTube link fills an empty duration; a hand-set duration is never overwritten.
    const newYoutube =
      (references && youtubeReferenceUrl(references)) || fields.youtubeUrl;
    const oldYoutube =
      (references && youtubeReferenceUrl(stored)) || existing.youtubeUrl;
    if (
      fields.durationSeconds == null &&
      existing.durationSeconds == null &&
      newYoutube &&
      newYoutube !== oldYoutube
    ) {
      fields.durationSeconds = await this.youtubeDuration(newYoutube);
      filledLength = true;
    }
    // Removing a reference also clears the legacy column, which would otherwise bring the link back.
    if (references) {
      const had = (key: "spotify" | "youtube", rows: ReferenceInput[]) =>
        rows.some((r) => findMagicReference(r.label)?.key === key);
      if (
        had("spotify", stored) &&
        !had("spotify", references) &&
        fields.spotifyTrackId === undefined
      ) {
        fields.spotifyTrackId = null;
      }
      if (
        had("youtube", stored) &&
        !had("youtube", references) &&
        fields.youtubeUrl === undefined
      ) {
        fields.youtubeUrl = null;
      }
    }
    const patch = Object.fromEntries(
      Object.entries(fields).filter(([, v]) => v !== undefined),
    );
    await this.db.transaction(async (tx) => {
      await tx
        .update(songs)
        .set({ ...patch, updatedAt: clock.date() })
        .where(eq(songs.id, songId));
      if (references) {
        await tx.delete(songLinks).where(eq(songLinks.songId, songId));
        await this.insertReferences(tx, songId, references);
      }
      await recordEdit(tx, {
        before: existing,
        linkedBefore: linked.ids,
        edit: input,
        filledLength,
      });
    });
    return this.get(bandId, songId);
  }

  /** Best-effort video length; null for non-YouTube input or any lookup failure. */
  async youtubeDuration(
    url: string | null | undefined,
  ): Promise<number | null> {
    if (!url) return null;
    try {
      const res = await this.youtube.getVideoMetadata(url);
      const sec = res.status === "ok" ? res.video.durationSeconds : null;
      return sec === null ? null : Math.min(sec, 86_400);
    } catch {
      return null;
    }
  }

  /**
   * Replaces a spotify.link short URL in the first "Spotify" row with the
   * canonical track link. A failed lookup keeps the row as entered.
   */
  private async resolveSpotifyShortLink(
    refs: ReferenceInput[],
  ): Promise<ReferenceInput[]> {
    const at = refs.findIndex(
      (r) => findMagicReference(r.label)?.key === "spotify",
    );
    const ref = refs[at];
    if (!ref || !isSpotifyShortLink(ref.value)) return refs;
    let id: string | null = null;
    try {
      id = await this.spotify.resolveShortLink(ref.value);
    } catch {
      id = null;
    }
    if (!id) return refs;
    return refs.map((r, i) =>
      i === at ? { ...r, value: spotifyTrackUrl(id) } : r,
    );
  }

  // ---- delete ----

  async remove(bandId: string, songId: string): Promise<DeletedSong> {
    await this.findRow(this.db, bandId, songId);
    const setlistCount = await this.countSetlists(songId);
    await this.db.transaction(async (tx) => {
      await detachBeforeSongDelete(tx, songId);
      await tx
        .update(songs)
        .set({ deletedAt: clock.date() })
        .where(eq(songs.id, songId));
    });
    return { id: songId, setlistCount };
  }

  // ---- helpers shared with the import and smart-add services ----

  async index(bandId: string): Promise<SongIndex> {
    const rows = await this.db
      .select({
        id: songs.id,
        title: songs.title,
        artist: songs.artist,
        spotifyTrackId: songs.spotifyTrackId,
      })
      .from(songs)
      .where(and(eq(songs.bandId, bandId), isNull(songs.deletedAt)));
    // Only Spotify rows matter for dedupe; the first row per song wins.
    const spotifyRows = await this.db
      .select({ songId: songLinks.songId, value: songLinks.value })
      .from(songLinks)
      .innerJoin(songs, eq(songs.id, songLinks.songId))
      .where(
        and(
          eq(songs.bandId, bandId),
          isNull(songs.deletedAt),
          sql`lower(btrim(${songLinks.label})) = 'spotify'`,
        ),
      )
      .orderBy(asc(songLinks.position), asc(songLinks.id));
    const firstSpotify = new Map<string, string>();
    for (const r of spotifyRows) {
      if (!firstSpotify.has(r.songId)) firstSpotify.set(r.songId, r.value);
    }
    return new SongIndex(
      rows.map((r) => {
        const ref = firstSpotify.get(r.id);
        return {
          id: r.id,
          title: r.title,
          artist: r.artist,
          spotifyTrackId: ref
            ? deriveSpotifyTrackId([{ label: "Spotify", value: ref }], null)
            : r.spotifyTrackId,
        };
      }),
    );
  }

  async findDuplicate(
    bandId: string,
    input: {
      title: string;
      artist?: string | null;
      spotifyTrackId?: string | null;
    },
  ): Promise<string | null> {
    return (await this.index(bandId)).find(input);
  }

  // ---- internals ----

  private summary(
    s: SongRow,
  ): Omit<
    SongSummary,
    keyof ReferenceLinks | "setlistCount" | "lastPlayedDate"
  > {
    return {
      id: s.id,
      title: s.title,
      artist: s.artist,
      durationSeconds: s.durationSeconds,
      imageUrl: s.imageUrl,
      createdAt: s.createdAt.toISOString(),
    };
  }

  private async findRow(
    db: Database | Tx,
    bandId: string,
    songId: string,
  ): Promise<SongRow> {
    if (!UUID_RE.test(songId)) throw new NotFoundException("Song not found");
    const [row] = await db
      .select()
      .from(songs)
      .where(
        and(
          eq(songs.id, songId),
          eq(songs.bandId, bandId),
          isNull(songs.deletedAt),
        ),
      );
    if (!row) throw new NotFoundException("Song not found");
    return row;
  }

  private async insertReferences(
    tx: Tx,
    songId: string,
    refs: ReferenceInput[],
  ): Promise<void> {
    if (refs.length === 0) return;
    await tx.insert(songLinks).values(
      refs.map((r, position) => ({
        songId,
        label: r.label,
        value: r.value,
        position,
      })),
    );
  }

  /** Setlists showing the song: those holding it and those linked to them. */
  private setlistsWith(songId: string) {
    return this.db
      .selectDistinct({ id: setlists.id })
      .from(setlistItems)
      .innerJoin(
        setlists,
        or(
          eq(setlists.id, setlistItems.setlistId),
          eq(setlists.linkedToSetlistId, setlistItems.setlistId),
        ),
      )
      .where(eq(setlistItems.songId, songId));
  }

  private async countSetlists(songId: string): Promise<number> {
    return (await this.setlistsWith(songId)).length;
  }

  private async detail(song: SongRow): Promise<SongDetail> {
    const [refs, setlistCount, lastPlayedDate, usedIn] = await Promise.all([
      this.db
        .select()
        .from(songLinks)
        .where(eq(songLinks.songId, song.id))
        .orderBy(asc(songLinks.position), asc(songLinks.id)),
      this.countSetlists(song.id),
      this.lastPlayed(song.id),
      this.usedIn(song.id),
    ]);
    const references: Reference[] = refs.map((r) => ({
      id: r.id,
      label: r.label,
      value: r.value,
      position: r.position,
    }));
    return {
      ...this.summary(song),
      ...linksFromReferences(references, song),
      setlistCount,
      lastPlayedDate,
      bandId: song.bandId,
      notes: song.notes,
      updatedAt: song.updatedAt.toISOString(),
      references,
      usedIn,
    };
  }

  private async lastPlayed(songId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ d: sql<string | null>`max(${gigs.date})::text` })
      .from(setlistItems)
      .innerJoin(gigSetlists, eq(gigSetlists.setlistId, setlistItems.setlistId))
      .innerJoin(gigs, eq(gigs.id, gigSetlists.gigId))
      .where(
        and(
          eq(setlistItems.songId, songId),
          isNull(gigs.deletedAt),
          sql`${gigs.date} <= current_date`,
        ),
      );
    return row?.d ?? null;
  }

  private async usedIn(songId: string): Promise<UsedIn[]> {
    const setlistIds = this.db
      .selectDistinct({ id: setlistItems.setlistId })
      .from(setlistItems)
      .where(eq(setlistItems.songId, songId));
    const [gigRows, practiceRows] = await Promise.all([
      this.db
        .select({
          setlistId: gigSetlists.setlistId,
          gigId: gigs.id,
          title: gigs.title,
          date: gigs.date,
        })
        .from(gigSetlists)
        .innerJoin(gigs, eq(gigs.id, gigSetlists.gigId))
        .where(
          and(
            inArray(gigSetlists.setlistId, setlistIds),
            isNull(gigs.deletedAt),
          ),
        )
        .orderBy(desc(gigs.date), asc(gigs.id)),
      this.nextPractice(songId),
    ]);
    return [
      ...gigRows.map((g): UsedIn => ({
        kind: "gig",
        setlistId: g.setlistId,
        gigId: g.gigId,
        title: g.title,
        date: g.date,
      })),
      ...practiceRows,
    ];
  }
  /** The earliest practice occurrence that has not started yet, whose resolved setlist holds the song. */
  private async nextPractice(songId: string): Promise<UsedIn[]> {
    const withSong = (await this.setlistsWith(songId)).map((r) => r.id);
    if (withSong.length === 0) return [];
    const hit = this.db
      .select({ id: practiceSetlistAssignments.seriesId })
      .from(practiceSetlistAssignments)
      .where(inArray(practiceSetlistAssignments.setlistId, withSong));
    const [assignments, seriesRows, overrides] = await Promise.all([
      this.db
        .select()
        .from(practiceSetlistAssignments)
        .where(inArray(practiceSetlistAssignments.seriesId, hit)),
      this.db
        .select()
        .from(practiceSeries)
        .where(
          and(
            inArray(practiceSeries.id, hit),
            isNull(practiceSeries.deletedAt),
          ),
        ),
      this.db
        .select()
        .from(practiceOccurrenceOverrides)
        .where(inArray(practiceOccurrenceOverrides.seriesId, hit)),
    ]);
    const now = clock.date();
    const from = new Date(now);
    from.setUTCHours(0, 0, 0, 0);
    const to = new Date(from.getTime() + 400 * 86_400_000);
    let next: {
      at: string;
      date: string;
      seriesId: string;
      title: string;
      setlistId: string;
    } | null = null;
    for (const series of seriesRows) {
      const rows = assignments.filter((a) => a.seriesId === series.id);
      const events = expandSeries(
        series,
        overrides.filter((o) => o.seriesId === series.id),
        from,
        to,
      );
      for (const ev of events) {
        if (new Date(ev.startsAt) < now) continue;
        const setlistId = resolveAssignment(
          rows,
          new Date(ev.originalStart),
        ).setlistId;
        if (!setlistId || !withSong.includes(setlistId)) continue;
        if (!next || ev.startsAt < next.at)
          next = {
            at: ev.startsAt,
            date: ev.date,
            seriesId: series.id,
            title: series.title,
            setlistId,
          };
      }
    }
    return next
      ? [
          {
            kind: "practice",
            setlistId: next.setlistId,
            seriesId: next.seriesId,
            title: next.title,
            effectiveFrom: next.at,
            date: next.date,
          },
        ]
      : [];
  }
}
