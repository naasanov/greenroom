import { BadRequestException, ConflictException } from "@nestjs/common";
import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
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
  type SetlistDetail,
  type SetlistItem,
} from "@greenroom/shared";
import { referenceLinks } from "../songs/reference-links.js";
import { clock } from "../clock/clock.js";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
type Db = Database | Tx;

/**
 * Live (non-deleted) songs of a setlist in order; soft-deleted songs keep their
 * rows but are hidden. A linked setlist yields its source's songs.
 */
export async function liveItems(
  db: Db,
  setlistId: string,
): Promise<SetlistItem[]> {
  const rows = await db
    .select({
      itemId: setlistItems.id,
      songId: songs.id,
      title: songs.title,
      artist: songs.artist,
      durationSeconds: songs.durationSeconds,
      imageUrl: songs.imageUrl,
      spotifyTrackId: songs.spotifyTrackId,
      youtubeUrl: songs.youtubeUrl,
    })
    .from(setlistItems)
    .innerJoin(songs, eq(songs.id, setlistItems.songId))
    .where(
      and(
        eq(
          setlistItems.setlistId,
          sql`coalesce((select s.linked_to_setlist_id from setlists s where s.id = ${setlistId}), ${setlistId}::uuid)`,
        ),
        isNull(songs.deletedAt),
      ),
    )
    .orderBy(asc(setlistItems.position), asc(setlistItems.id));
  const links = await referenceLinks(
    db,
    rows.map((r) => ({ ...r, id: r.songId })),
  );
  return rows.map((r, position) => ({
    ...r,
    ...links.get(r.songId)!,
    position,
  }));
}

export async function readSetlist(
  db: Db,
  bandId: string,
  setlistId: string,
): Promise<SetlistDetail | null> {
  const [sl] = await db
    .select({
      linkedToSetlistId: setlists.linkedToSetlistId,
      gigId: gigs.id,
      gigTitle: gigs.title,
      date: gigs.date,
    })
    .from(setlists)
    .leftJoin(
      gigSetlists,
      eq(gigSetlists.setlistId, setlists.linkedToSetlistId),
    )
    .leftJoin(gigs, eq(gigs.id, gigSetlists.gigId))
    .where(and(eq(setlists.id, setlistId), eq(setlists.bandId, bandId)));
  if (!sl) return null;
  const items = await liveItems(db, setlistId);
  return {
    id: setlistId,
    bandId,
    items,
    songCount: items.length,
    totalDurationSeconds: items.reduce(
      (sum, i) => sum + (i.durationSeconds ?? 0),
      0,
    ),
    unknownDurationCount: items.filter((i) => i.durationSeconds === null)
      .length,
    linkedTo:
      sl.linkedToSetlistId && sl.gigId
        ? {
            setlistId: sl.linkedToSetlistId,
            gigId: sl.gigId,
            gigTitle: sl.gigTitle!,
            date: sl.date!,
          }
        : null,
  };
}

/** Throws 400 unless every id is a live song of the band. */
export async function assertBandSongs(
  db: Db,
  bandId: string,
  songIds: readonly string[],
): Promise<void> {
  const unique = [...new Set(songIds)];
  if (unique.length === 0) return;
  const found = await db
    .select({ id: songs.id })
    .from(songs)
    .where(
      and(
        inArray(songs.id, unique),
        eq(songs.bandId, bandId),
        isNull(songs.deletedAt),
      ),
    );
  const ok = new Set(found.map((f) => f.id));
  const missing = unique.filter((id) => !ok.has(id));
  if (missing.length > 0) {
    throw new BadRequestException({
      code: SETLIST_ERROR_CODES.songNotFound,
      message: "Some songs are not in this band's library",
      songIds: missing,
    });
  }
}

/** Locks the setlist row so concurrent edits serialize; returns what it links to. */
export async function lockSetlist(
  tx: Tx,
  setlistId: string,
): Promise<string | null> {
  const [row] = await tx
    .select({ linkedTo: setlists.linkedToSetlistId })
    .from(setlists)
    .where(eq(setlists.id, setlistId))
    .for("update");
  return row?.linkedTo ?? null;
}

export function setlistLinkedError(): ConflictException {
  return new ConflictException({
    code: SETLIST_ERROR_CODES.setlistLinked,
    message: "This setlist is linked to a gig; unlink it to edit",
  });
}

async function touch(tx: Tx, setlistId: string): Promise<void> {
  await tx
    .update(setlists)
    .set({ updatedAt: clock.date() })
    .where(eq(setlists.id, setlistId));
}

/** Replaces every row (hidden soft-deleted ones included) with the given order. */
export async function replaceItems(
  tx: Tx,
  setlistId: string,
  songIds: readonly string[],
): Promise<void> {
  await tx.delete(setlistItems).where(eq(setlistItems.setlistId, setlistId));
  if (songIds.length > 0) {
    await tx
      .insert(setlistItems)
      .values(
        songIds.map((songId, position) => ({ setlistId, songId, position })),
      );
  }
  await touch(tx, setlistId);
}

/** Appends songs that are not already live in the setlist. */
export async function appendSongs(
  tx: Tx,
  setlistId: string,
  songIds: readonly string[],
): Promise<void> {
  const present = new Set(
    (await liveItems(tx, setlistId)).map((i) => i.songId),
  );
  const toAdd = songIds.filter(
    (id, i) => !present.has(id) && songIds.indexOf(id) === i,
  );
  if (toAdd.length > 0) {
    const [{ next } = { next: 0 }] = await tx
      .select({
        next: sql<number>`coalesce(max(${setlistItems.position}), -1) + 1`.mapWith(
          Number,
        ),
      })
      .from(setlistItems)
      .where(eq(setlistItems.setlistId, setlistId));
    await tx
      .insert(setlistItems)
      .values(
        toAdd.map((songId, i) => ({ setlistId, songId, position: next + i })),
      );
    await touch(tx, setlistId);
  }
}

async function setLink(
  tx: Tx,
  setlistId: string,
  sourceId: string | null,
): Promise<void> {
  await tx
    .update(setlists)
    .set({ linkedToSetlistId: sourceId, updatedAt: clock.date() })
    .where(eq(setlists.id, setlistId));
}

/** Makes `targetId` follow `sourceId`, dropping its own items. */
export async function linkItems(
  tx: Tx,
  sourceId: string,
  targetId: string,
): Promise<void> {
  await tx.delete(setlistItems).where(eq(setlistItems.setlistId, targetId));
  await setLink(tx, targetId, sourceId);
}

/** Gives a linked setlist its own copy of the songs it shows and clears the link. */
export async function unlinkSetlist(tx: Tx, setlistId: string): Promise<void> {
  const ids = (await liveItems(tx, setlistId)).map((i) => i.songId);
  await replaceItems(tx, setlistId, ids);
  await setLink(tx, setlistId, null);
}

/** Setlists that follow `sourceId`, row-locked. */
async function lockFollowers(tx: Tx, sourceId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: setlists.id })
    .from(setlists)
    .where(eq(setlists.linkedToSetlistId, sourceId))
    .orderBy(asc(setlists.id))
    .for("update");
  return rows.map((r) => r.id);
}

export async function hasFollowers(db: Db, sourceId: string): Promise<boolean> {
  const rows = await db
    .select({ id: setlists.id })
    .from(setlists)
    .where(eq(setlists.linkedToSetlistId, sourceId))
    .limit(1);
  return rows.length > 0;
}

/**
 * Unlinks every follower of `sourceId`, each keeping `snapshot` (by default the
 * source's current songs). The caller holds the source's row lock.
 */
export async function detachFollowers(
  tx: Tx,
  sourceId: string,
  snapshot?: readonly string[],
): Promise<void> {
  const followers = await lockFollowers(tx, sourceId);
  if (followers.length === 0) return;
  const ids = snapshot ?? (await liveItems(tx, sourceId)).map((i) => i.songId);
  for (const id of followers) {
    await replaceItems(tx, id, ids);
    await setLink(tx, id, null);
  }
}

/** Call before soft-deleting a song: sources it would leave empty let go of their followers. */
export async function detachBeforeSongDelete(
  tx: Tx,
  songId: string,
): Promise<void> {
  // Only gig setlists can be link sources.
  const sources = await tx
    .select({ id: setlists.id })
    .from(setlists)
    .where(
      inArray(
        setlists.id,
        tx
          .select({ id: setlistItems.setlistId })
          .from(setlistItems)
          .innerJoin(
            gigSetlists,
            eq(gigSetlists.setlistId, setlistItems.setlistId),
          )
          .where(eq(setlistItems.songId, songId)),
      ),
    )
    .orderBy(asc(setlists.id))
    .for("update");
  for (const { id } of sources) {
    const live = await liveItems(tx, id);
    if (live.length === 1 && live[0]!.songId === songId) {
      await detachFollowers(tx, id, [songId]);
    }
  }
}

/** Copies the live songs of `sourceId` into `targetId`. */
export async function copyItems(
  tx: Tx,
  sourceId: string,
  targetId: string,
  mode: "replace" | "append",
): Promise<void> {
  const ids = (await liveItems(tx, sourceId)).map((i) => i.songId);
  if (mode === "replace") await replaceItems(tx, targetId, ids);
  else await appendSongs(tx, targetId, ids);
}
