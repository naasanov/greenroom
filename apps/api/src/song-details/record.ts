import { and, asc, eq } from "drizzle-orm";
import {
  songFetchedDetails,
  songLinks,
  songs,
  type Database,
  type FetchedSongDetails,
} from "@greenroom/db";
import {
  FETCHED_SONG_FIELDS,
  type FetchedSong,
  type FetchedSongField,
} from "@greenroom/shared";
import { clock } from "../clock/clock.js";
import { parseSpotifyId, parseYoutubeId } from "../integrations/index.js";
import { linksFromReferences } from "../songs/reference-links.js";
import {
  PROVIDER_FIELDS,
  SONG_PROVIDERS,
  editedFields,
  holdsFetchedLength,
  isYoutubeVideoId,
  type SongProvider,
} from "./plan.js";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Db = Database | Tx;
type SongRow = typeof songs.$inferSelect;

export type LinkedIds = Record<SongProvider, string | null>;

const pick = (
  song: SongRow,
  fields: readonly FetchedSongField[],
): FetchedSongDetails => Object.fromEntries(fields.map((f) => [f, song[f]]));

/** The Spotify track and YouTube video a song points at. */
export async function linkedIds(db: Db, song: SongRow): Promise<LinkedIds> {
  const refs = await db
    .select({ label: songLinks.label, value: songLinks.value })
    .from(songLinks)
    .where(eq(songLinks.songId, song.id))
    .orderBy(asc(songLinks.position), asc(songLinks.id));
  const links = linksFromReferences(refs, song);
  return {
    spotify:
      links.spotifyTrackId === null
        ? null
        : parseSpotifyId(links.spotifyTrackId),
    youtube: parseYoutubeId(links.youtubeUrl ?? ""),
  };
}

export async function saveRecord(
  db: Db,
  record: typeof songFetchedDetails.$inferInsert,
): Promise<void> {
  await db
    .insert(songFetchedDetails)
    .values(record)
    .onConflictDoUpdate({
      target: [songFetchedDetails.songId, songFetchedDetails.provider],
      set: record,
    });
}

const stamped = () => {
  const now = clock.date();
  return { fetchedAt: now, checkedAt: now, missing: false };
};

/**
 * Records a new song's provenance per linked provider. `claim` names what the
 * client saved as given; `filledLength` means the server looked the length up.
 */
export async function recordCreated(
  db: Db,
  song: SongRow,
  claim: FetchedSong | undefined,
  filledLength: boolean,
): Promise<void> {
  const ids = await linkedIds(db, song);
  for (const provider of SONG_PROVIDERS) {
    const claimed =
      claim?.provider === provider &&
      (provider !== "youtube" || isYoutubeVideoId(claim.externalId))
        ? claim
        : undefined;
    let externalId = ids[provider];
    let fields: FetchedSongField[] = [];
    if (provider === "spotify") {
      if (claimed && claimed.externalId === externalId) {
        fields = claimed.fields.filter(
          (f) => !(filledLength && f === "durationSeconds"),
        );
      }
    } else if (filledLength) {
      fields = ["durationSeconds"];
    } else if (claimed?.fields.includes("durationSeconds")) {
      // The claimed video is the length's source, linked or not.
      externalId = claimed.externalId;
      fields = ["durationSeconds"];
    }
    if (!externalId) continue;
    await saveRecord(db, {
      songId: song.id,
      provider,
      externalId,
      details: pick(song, fields),
      ...stamped(),
    });
  }
}

/** Every detail of a freshly imported track is Spotify's. */
export async function recordImported(
  db: Db,
  songId: string,
  trackId: string | null,
): Promise<void> {
  if (!trackId) return;
  const [song] = await db.select().from(songs).where(eq(songs.id, songId));
  if (!song) return;
  await saveRecord(db, {
    songId,
    provider: "spotify",
    externalId: trackId,
    details: pick(song, FETCHED_SONG_FIELDS),
    ...stamped(),
  });
}

/**
 * Applies a hand edit, inside its transaction: edited fields leave the records,
 * and a changed link starts an empty record unless a fetched length remains.
 */
export async function recordEdit(
  db: Db,
  change: {
    before: SongRow;
    linkedBefore: LinkedIds;
    edit: FetchedSongDetails;
    /** The server looked the new length up from the linked video. */
    filledLength: boolean;
  },
): Promise<void> {
  const songId = change.before.id;
  const [after] = await db.select().from(songs).where(eq(songs.id, songId));
  if (!after) return;
  const ids = await linkedIds(db, after);
  const edited = editedFields(change.before, change.edit);
  const records = await db
    .select()
    .from(songFetchedDetails)
    .where(eq(songFetchedDetails.songId, songId));
  for (const provider of SONG_PROVIDERS) {
    const record = records.find((r) => r.provider === provider);
    const externalId = ids[provider];
    const byHand = PROVIDER_FIELDS[provider].every((f) => edited.includes(f));
    const details: FetchedSongDetails = { ...record?.details };
    for (const f of edited) delete details[f];
    // A fetched length stays tied to its source video when the link changes.
    const keepsSource =
      provider === "youtube" &&
      holdsFetchedLength(details.durationSeconds, after.durationSeconds);

    if (provider === "youtube" && change.filledLength && externalId) {
      await saveRecord(db, {
        songId,
        provider,
        externalId,
        details: pick(after, ["durationSeconds"]),
        ...stamped(),
      });
    } else if (externalId !== change.linkedBefore[provider] && !keepsSource) {
      if (externalId) {
        await saveRecord(db, {
          songId,
          provider,
          externalId,
          details: {},
          ...stamped(),
        });
      } else if (record) {
        await db
          .delete(songFetchedDetails)
          .where(
            and(
              eq(songFetchedDetails.songId, songId),
              eq(songFetchedDetails.provider, provider),
            ),
          );
      }
    } else if (record) {
      await saveRecord(db, {
        ...record,
        details,
        // With every field hand-edited there is nothing left to compare.
        fetchedAt: byHand ? clock.date() : record.fetchedAt,
      });
    } else if (externalId && byHand) {
      await saveRecord(db, {
        songId,
        provider,
        externalId,
        details: {},
        ...stamped(),
      });
    }
  }
}
