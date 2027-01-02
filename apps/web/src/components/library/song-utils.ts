import {
  FETCHED_SONG_FIELDS,
  MAGIC_REFERENCES,
  SUGGESTIBLE_REFERENCES,
  findMagicReference,
  validateMagicReferenceValue,
  songSortSchema,
  youtubeVideoId,
  type FetchedSong,
  type MagicReference,
  type ReferenceSuggestion,
  type ReferenceTag,
  type SongCandidate,
  type SongSort,
} from "@greenroom/shared";

export { providerSourceUrl, sourceUrlOf } from "@greenroom/shared";

export const SORT_LABELS: Record<SongSort, string> = {
  recent: "Recently added",
  title: "Title A-Z",
  artist: "Artist A-Z",
  lastPlayed: "Last played",
  mostPlayed: "Most played",
};

const SORT_KEY = "greenroom:library-sort";

/** Reads the per-device sort; storage can be blocked, so failures fall back. */
export function loadSort(): SongSort {
  try {
    const parsed = songSortSchema.safeParse(localStorage.getItem(SORT_KEY));
    if (parsed.success) return parsed.data;
  } catch {
    // Storage unavailable: use the default.
  }
  return "recent";
}

export function saveSort(sort: SongSort): void {
  try {
    localStorage.setItem(SORT_KEY, sort);
  } catch {
    // Storage unavailable: the choice just won't persist.
  }
}

export function formatDuration(seconds: number | null): string | null {
  if (seconds === null) return null;
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** Parses "m:ss" or "h:mm:ss"; empty is null, anything else is undefined. */
export function parseDuration(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const m = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/.exec(t);
  if (!m) return undefined;
  return Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

/** Spotify art first, then the YouTube thumbnail, else nothing. */
export function songArt(song: {
  imageUrl: string | null;
  youtubeUrl: string | null;
}): string | null {
  if (song.imageUrl) return song.imageUrl;
  const id = youtubeVideoId(song.youtubeUrl);
  return id ? `https://i.ytimg.com/vi/${id}/hqdefault.jpg` : null;
}

export interface SongFormValues {
  title: string;
  artist: string;
  duration: string;
  notes: string;
  references: { id: string; label: string; value: string }[];
}

/** Maps form values to the API body; blank reference rows are dropped. */
export function toSongBody(values: SongFormValues) {
  return {
    title: values.title.trim(),
    artist: values.artist.trim() || null,
    durationSeconds: parseDuration(values.duration) ?? null,
    notes: values.notes.trim() || null,
    references: values.references
      .filter((r) => r.value.trim())
      .map((r) => ({
        label: r.label.trim() || hostOf(r.value) || "Link",
        value: r.value.trim(),
      })),
  };
}

/**
 * Names the details being saved exactly as the search or link result gave them,
 * so the server keeps those current and leaves hand-edited ones alone.
 */
export function fetchedClaim(
  candidate: SongCandidate,
  body: {
    title: string;
    artist: string | null;
    durationSeconds: number | null;
    imageUrl: string | null;
  },
): FetchedSong | undefined {
  const externalId =
    candidate.source === "spotify"
      ? candidate.spotifyTrackId
      : youtubeVideoId(candidate.youtubeUrl);
  if (!externalId) return undefined;
  const given = {
    title: candidate.title.trim(),
    artist: candidate.artist?.trim() || null,
    durationSeconds: candidate.durationSeconds,
    imageUrl: candidate.imageUrl,
  };
  return {
    provider: candidate.source,
    externalId,
    fields: FETCHED_SONG_FIELDS.filter(
      (f) => given[f] !== null && body[f] === given[f],
    ),
  };
}

/** The row's magic key when its link is filled in but off that provider's hosts, else undefined. */
export function invalidMagicKey(row: {
  label: string;
  value: string;
}): MagicReference | undefined {
  const magic = findMagicReference(row.label);
  const value = row.value.trim();
  return magic && value && !validateMagicReferenceValue(magic, value)
    ? magic
    : undefined;
}

export function hasInvalidMagicRow(
  rows: { label: string; value: string }[],
): boolean {
  return rows.some((r) => invalidMagicKey(r) !== undefined);
}

function hostOf(value: string): string | null {
  try {
    return new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`)
      .hostname;
  } catch {
    return null;
  }
}

const hostOfUrl = (value: string): string | null => {
  try {
    return new URL(value).hostname.toLowerCase();
  } catch {
    return null;
  }
};

/** Position of a chip label in the whitelist (suggestions, then Ultimate Guitar). */
const whitelistIndex = (label: string): number => {
  const l = label.trim().toLowerCase();
  const i = MAGIC_REFERENCES.findIndex((r) => r.label.toLowerCase() === l);
  return i < 0 ? MAGIC_REFERENCES.length : i;
};

/**
 * Orders chips by how many band songs use their label, highest first. Labels
 * missing from `tags` count as 0, and ties follow whitelist order.
 */
export function orderChipsByUsage<T extends { label: string }>(
  chips: T[],
  tags: ReferenceTag[],
): T[] {
  const counts = new Map<string, number>();
  for (const t of tags) {
    const l = t.label.trim().toLowerCase();
    counts.set(l, (counts.get(l) ?? 0) + t.count);
  }
  const count = (c: T) => counts.get(c.label.trim().toLowerCase()) ?? 0;
  return [...chips].sort(
    (a, b) =>
      count(b) - count(a) || whitelistIndex(a.label) - whitelistIndex(b.label),
  );
}

/** Drops suggestions the song already has and orders the rest by band usage. */
export function rankSuggestions(
  suggestions: ReferenceSuggestion[],
  rows: { label: string; value: string }[],
  tags: ReferenceTag[],
): ReferenceSuggestion[] {
  const hasIt = (s: ReferenceSuggestion) =>
    rows.some((r) => {
      const value = r.value.trim();
      if (r.label.trim().toLowerCase() === s.label.toLowerCase()) return true;
      if (value === s.value) return true;
      // Streaming links on the same service count as the same reference.
      const host = hostOfUrl(s.value);
      return host !== null && hostOfUrl(value) === host;
    });
  const listed = suggestions.filter(
    (s) => SUGGESTIBLE_REFERENCES.some((r) => r.key === s.key) && !hasIt(s),
  );
  return orderChipsByUsage(listed, tags);
}
