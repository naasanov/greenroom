import type { FetchedSongDetails } from "@greenroom/db";
import { FETCHED_SONG_FIELDS, type FetchedSongField } from "@greenroom/shared";

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const REFRESH_EVERY_MS = 7 * DAY_MS;
export const RETRY_AFTER_ERROR_MS = DAY_MS;
/** YouTube API data older than this is deleted; the margin keeps it under 30 days. */
export const YOUTUBE_MAX_AGE_MS = 29 * DAY_MS;

export const SONG_PROVIDERS = ["spotify", "youtube"] as const;
export type SongProvider = (typeof SONG_PROVIDERS)[number];

/** The fields each provider keeps current. */
export const PROVIDER_FIELDS: Record<
  SongProvider,
  readonly FetchedSongField[]
> = { spotify: FETCHED_SONG_FIELDS, youtube: ["durationSeconds"] };

const DURATION_MAX = 86_400;

/** A provider length in whole seconds; missing or zero means it gave none. */
export function providerSeconds(
  seconds: number | null | undefined,
): number | null {
  if (!seconds || seconds < 0) return null;
  return Math.min(Math.round(seconds), DURATION_MAX) || null;
}

/** At most `max` code units, never ending in half a surrogate pair. */
export const clipText = (text: string, max: number): string =>
  text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");

export const isYoutubeVideoId = (id: string): boolean =>
  /^[A-Za-z0-9_-]{11}$/.test(id);

/** True while the song holds a length that a video really gave. */
export const holdsFetchedLength = (
  claimed: number | null | undefined,
  current: number | null,
): boolean => claimed != null && claimed === current;

/** 15 minutes doubling to a day, never shorter than the provider asked for. */
export function pauseMs(failures: number, retryAfterSeconds = 0): number {
  const doubled = 15 * MINUTE_MS * 2 ** Math.min(failures - 1, 10);
  return Math.max(retryAfterSeconds * 1000, Math.min(doubled, DAY_MS));
}

export interface RefreshPlan {
  /** Song columns to write. */
  patch: FetchedSongDetails;
  /** The fields the provider still owns afterwards. */
  details: FetchedSongDetails;
}

/**
 * A field is written only while the song holds the recorded value; any other
 * value means someone edited it, and it leaves the record for good. A blank
 * provider value never replaces a stored one.
 */
export function planRefresh(
  current: Required<FetchedSongDetails>,
  recorded: FetchedSongDetails,
  fresh: FetchedSongDetails,
): RefreshPlan {
  const patch: Record<string, unknown> = {};
  const details: Record<string, unknown> = {};
  for (const field of FETCHED_SONG_FIELDS) {
    if (!(field in recorded) || current[field] !== recorded[field]) continue;
    const next = fresh[field] ?? recorded[field];
    details[field] = next;
    if (next !== current[field]) patch[field] = next;
  }
  return { patch, details };
}

/** The fields of `recorded` that a hand edit writing `edit` takes over. */
export function editedFields(
  current: Required<FetchedSongDetails>,
  edit: FetchedSongDetails,
): FetchedSongField[] {
  return FETCHED_SONG_FIELDS.filter(
    (f) => edit[f] !== undefined && edit[f] !== current[f],
  );
}

/**
 * For a song with no record: only a value equal to the provider's current one
 * counts as fetched. Anything else may be a hand edit and is left alone.
 */
export function adoptFields(
  current: Required<FetchedSongDetails>,
  fresh: FetchedSongDetails,
  fields: readonly FetchedSongField[],
): FetchedSongDetails {
  return Object.fromEntries(
    fields
      .filter((f) => fresh[f] != null && current[f] === fresh[f])
      .map((f) => [f, current[f]]),
  );
}
