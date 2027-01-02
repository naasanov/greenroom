import { z } from "zod";
import { UG_HOST_LIST, isUltimateGuitarUrl } from "./chords.js";

export const SONG_ERROR_CODES = {
  duplicateSong: "DUPLICATE_SONG",
  playlistNotFound: "PLAYLIST_NOT_FOUND_OR_PRIVATE",
  playlistForbidden: "PLAYLIST_FORBIDDEN",
  spotifyLoginRequired: "SPOTIFY_LOGIN_REQUIRED",
  spotifyReconnectRequired: "SPOTIFY_RECONNECT_REQUIRED",
  nothingToExport: "NOTHING_TO_EXPORT",
} as const;

/** Trims, and maps an empty string to null so cleared fields store null. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((s) => (s === "" ? null : s))
    .nullable();

export const referenceInputSchema = z.object({
  label: z.string().trim().min(1).max(100),
  value: z.string().trim().min(1).max(2000),
});
export type ReferenceInput = z.infer<typeof referenceInputSchema>;

export const referenceSchema = referenceInputSchema.extend({
  id: z.string().uuid(),
  position: z.number().int(),
});
export type Reference = z.infer<typeof referenceSchema>;

const songFields = {
  title: z.string().trim().min(1).max(300),
  artist: optionalText(300),
  durationSeconds: z.number().int().min(0).max(86_400).nullable(),
  notes: optionalText(10_000),
  imageUrl: optionalText(2048),
  spotifyTrackId: optionalText(64),
  youtubeUrl: optionalText(2048),
};

/** The details a provider refresh may keep current. */
export const FETCHED_SONG_FIELDS = [
  "title",
  "artist",
  "durationSeconds",
  "imageUrl",
] as const;
export type FetchedSongField = (typeof FETCHED_SONG_FIELDS)[number];

/** Names the fields sent exactly as a Spotify or YouTube result gave them. */
export const fetchedSongSchema = z.object({
  provider: z.enum(["spotify", "youtube"]),
  externalId: z.string().regex(/^[\w-]{1,64}$/),
  fields: z.array(z.enum(FETCHED_SONG_FIELDS)).max(FETCHED_SONG_FIELDS.length),
});
export type FetchedSong = z.infer<typeof fetchedSongSchema>;

export const createSongSchema = z.object({
  title: songFields.title,
  artist: songFields.artist.optional(),
  durationSeconds: songFields.durationSeconds.optional(),
  notes: songFields.notes.optional(),
  imageUrl: songFields.imageUrl.optional(),
  spotifyTrackId: songFields.spotifyTrackId.optional(),
  youtubeUrl: songFields.youtubeUrl.optional(),
  references: z.array(referenceInputSchema).max(50).optional(),
  /** Omitted fields count as hand-edited. */
  fetched: fetchedSongSchema.optional(),
  /** Skips the duplicate check. */
  force: z.boolean().optional(),
});
export type CreateSong = z.infer<typeof createSongSchema>;

export const updateSongSchema = z.object({
  title: songFields.title.optional(),
  artist: songFields.artist.optional(),
  durationSeconds: songFields.durationSeconds.optional(),
  notes: songFields.notes.optional(),
  imageUrl: songFields.imageUrl.optional(),
  spotifyTrackId: songFields.spotifyTrackId.optional(),
  youtubeUrl: songFields.youtubeUrl.optional(),
  /** When present, replaces every reference row, in this order. */
  references: z.array(referenceInputSchema).max(50).optional(),
});
export type UpdateSong = z.infer<typeof updateSongSchema>;

export const SONG_SORTS = [
  "recent",
  "title",
  "artist",
  "lastPlayed",
  "mostPlayed",
] as const;
export const songSortSchema = z.enum(SONG_SORTS);
export type SongSort = z.infer<typeof songSortSchema>;

export const listSongsQuerySchema = z.object({
  q: z.string().trim().max(200).optional(),
  sort: songSortSchema.optional(),
});
export type ListSongsQuery = z.infer<typeof listSongsQuerySchema>;

export interface SongSummary {
  id: string;
  title: string;
  artist: string | null;
  durationSeconds: number | null;
  imageUrl: string | null;
  spotifyTrackId: string | null;
  youtubeUrl: string | null;
  /** Value of the song's first "YouTube Music" reference, if any. */
  youtubeMusicUrl: string | null;
  createdAt: string;
  /** Distinct setlists containing the song. */
  setlistCount: number;
  /** Date (YYYY-MM-DD) of the latest gig, on or before today, whose setlist has the song. */
  lastPlayedDate: string | null;
}

export type UsedIn =
  | {
      kind: "gig";
      setlistId: string;
      gigId: string;
      title: string;
      date: string;
    }
  | {
      kind: "practice";
      setlistId: string;
      seriesId: string;
      title: string;
      effectiveFrom: string;
      /** Local date (YYYY-MM-DD, series time zone) of the occurrence, as in the practice's `?date=` link. */
      date: string;
    };

export interface SongDetail extends SongSummary {
  bandId: string;
  notes: string | null;
  updatedAt: string;
  references: Reference[];
  usedIn: UsedIn[];
}

/** A reference tag used in the band's songs, with how many songs use it. */
export interface ReferenceTag {
  label: string;
  count: number;
}

export type SongCreated = SongDetail;

export interface DeletedSong {
  id: string;
  setlistCount: number;
}

export const resolveSongSchema = z.object({
  input: z.string().trim().min(1).max(2048),
});
export type ResolveSong = z.infer<typeof resolveSongSchema>;

export interface SongCandidate {
  source: "spotify" | "youtube";
  title: string;
  artist: string | null;
  durationSeconds: number | null;
  imageUrl: string | null;
  spotifyTrackId: string | null;
  youtubeUrl: string | null;
  /** Rows to prefill, e.g. the source link. */
  references: ReferenceInput[];
  /** Id of a library song that would be a duplicate, if any. */
  existingSongId: string | null;
}

export interface ResolveResult {
  /** How the input was interpreted. `playlist` means use the import flow instead. */
  kind: "spotify-link" | "youtube-link" | "search" | "playlist";
  candidates: SongCandidate[];
}

const SPOTIFY_REFERENCE = {
  key: "spotify",
  label: "Spotify",
  musiclink: "spotify",
  hosts: ["open.spotify.com", "spotify.link"],
} as const;
const YOUTUBE_MUSIC_REFERENCE = {
  key: "youtubeMusic",
  label: "YouTube Music",
  musiclink: "youtube_music",
  hosts: ["music.youtube.com"],
} as const;
const YOUTUBE_REFERENCE = {
  key: "youtube",
  label: "YouTube",
  musiclink: "youtube",
  hosts: ["www.youtube.com", "youtube.com", "m.youtube.com", "youtu.be"],
} as const;
const APPLE_MUSIC_REFERENCE = {
  key: "appleMusic",
  label: "Apple Music",
  musiclink: "apple_music",
  hosts: ["music.apple.com"],
} as const;

/**
 * The references MusicLink can suggest, in tie-break order. `musiclink` is the
 * MusicLink platform key and `hosts` the only hosts a value may use. YouTube
 * Music and Apple Music are provider-button links, never suggestions.
 */
export const SUGGESTIBLE_REFERENCES = [
  SPOTIFY_REFERENCE,
  YOUTUBE_REFERENCE,
] as const;
export type SuggestibleKey = (typeof SUGGESTIBLE_REFERENCES)[number]["key"];

/** Every magic label key: the suggestible references, the provider-only ones and Ultimate Guitar. */
export const MAGIC_REFERENCES = [
  SPOTIFY_REFERENCE,
  YOUTUBE_MUSIC_REFERENCE,
  YOUTUBE_REFERENCE,
  APPLE_MUSIC_REFERENCE,
  {
    key: "ultimateGuitar",
    label: "Ultimate Guitar",
    hosts: UG_HOST_LIST,
  },
] as const;
export type MagicReference = (typeof MAGIC_REFERENCES)[number];

/** The magic key whose label equals `label` (trimmed, case-insensitive). */
export function findMagicReference(label: string): MagicReference | undefined {
  const l = label.trim().toLowerCase();
  return MAGIC_REFERENCES.find((r) => r.label.toLowerCase() === l);
}

/** The value of the first "YouTube Music" reference row, or null. */
export function youtubeMusicReferenceUrl(
  refs: readonly { label: string; value: string }[],
): string | null {
  const ref = refs.find(
    (r) => findMagicReference(r.label)?.key === "youtubeMusic",
  );
  return ref?.value ?? null;
}

type LabeledValue = { label: string; value: string };

/** The value of the first reference row whose label is the given magic key, or null. */
function firstReferenceValue(
  refs: readonly LabeledValue[],
  key: MagicReference["key"],
): string | null {
  return (
    refs.find((r) => findMagicReference(r.label)?.key === key)?.value ?? null
  );
}

/** The value of the first "Spotify" reference row, or null. */
export const spotifyReferenceUrl = (refs: readonly LabeledValue[]) =>
  firstReferenceValue(refs, "spotify");

/** The value of the first "YouTube" reference row, or null. */
export const youtubeReferenceUrl = (refs: readonly LabeledValue[]) =>
  firstReferenceValue(refs, "youtube");

/** The music apps a user can pick as their default listening provider. */
export const MUSIC_PROVIDERS = [
  "spotify",
  "youtube-music",
  "apple-music",
] as const;
export const musicProviderSchema = z.enum(MUSIC_PROVIDERS);
export type MusicProvider = z.infer<typeof musicProviderSchema>;

export const MUSIC_PROVIDER_LABELS: Record<MusicProvider, string> = {
  spotify: "Spotify",
  "youtube-music": "YouTube Music",
  "apple-music": "Apple Music",
};

/** True for a reference label that the provider button shows instead of the list. */
export function isMusicProviderReference(label: string): boolean {
  const key = findMagicReference(label)?.key;
  return key === "spotify" || key === "youtubeMusic" || key === "appleMusic";
}

const PROVIDER_MAGIC_KEYS: Record<MusicProvider, MagicReference["key"]> = {
  spotify: "spotify",
  "youtube-music": "youtubeMusic",
  "apple-music": "appleMusic",
};

/**
 * The first reference row per provider whose value `toHref` accepts. Rows
 * with other values or repeated labels are left out.
 */
export function songProviderRows<R extends LabeledValue>(
  refs: readonly R[],
  toHref: (value: string) => string | null = (v) => v,
): Partial<Record<MusicProvider, { row: R; href: string }>> {
  const out: Partial<Record<MusicProvider, { row: R; href: string }>> = {};
  for (const p of MUSIC_PROVIDERS) {
    for (const row of refs) {
      if (findMagicReference(row.label)?.key !== PROVIDER_MAGIC_KEYS[p]) {
        continue;
      }
      const href = toHref(row.value);
      if (href) {
        out[p] = { row, href };
        break;
      }
    }
  }
  return out;
}

/** MusicLink platform key per provider. */
export const MUSIC_PROVIDER_PLATFORMS: Record<MusicProvider, string> = {
  spotify: SPOTIFY_REFERENCE.musiclink,
  "youtube-music": YOUTUBE_MUSIC_REFERENCE.musiclink,
  "apple-music": APPLE_MUSIC_REFERENCE.musiclink,
};

/** Every MusicLink platform the backend keeps: the suggestible references and the providers. */
export const MUSICLINK_PLATFORMS: readonly string[] = [
  ...new Set([
    ...SUGGESTIBLE_REFERENCES.map((r) => r.musiclink),
    ...Object.values(MUSIC_PROVIDER_PLATFORMS),
  ]),
];

/** Links the backend resolved per provider; absent where MusicLink had none. */
export type ProviderLinks = Partial<Record<MusicProvider, string>>;

/** The provider links in a MusicLink result, keeping only https links on the provider's own hosts. */
export function providerLinksFromPlatforms(
  platforms: Readonly<Record<string, string>>,
): ProviderLinks {
  const out: ProviderLinks = {};
  for (const p of MUSIC_PROVIDERS) {
    const value = platforms[MUSIC_PROVIDER_PLATFORMS[p]];
    const entry = MAGIC_REFERENCES.find(
      (r) => r.key === PROVIDER_MAGIC_KEYS[p],
    );
    if (value && entry && validateMagicReferenceValue(entry, value)) {
      out[p] = value;
    }
  }
  return out;
}

/** A search on the provider for the song, used when no direct link is known. */
export function providerSearchUrl(
  provider: MusicProvider,
  song: { title: string; artist: string | null },
): string {
  const q = encodeURIComponent(
    [song.title, song.artist].filter(Boolean).join(" ").trim(),
  );
  switch (provider) {
    case "spotify":
      return `https://open.spotify.com/search/${q}`;
    case "youtube-music":
      return `https://music.youtube.com/search?q=${q}`;
    case "apple-music":
      return `https://music.apple.com/search?term=${q}`;
  }
}

/**
 * The song's link per music provider; every provider has one. In order: the
 * song's own reference row, the stored Spotify track id, the link the backend
 * resolved, then a provider search for the title and artist.
 */
export function songProviderLinks(
  refs: readonly LabeledValue[],
  song: {
    title: string;
    artist: string | null;
    spotifyTrackId: string | null;
  },
  options: {
    toHref?: (value: string) => string | null;
    resolved?: ProviderLinks;
  } = {},
): Record<MusicProvider, string> {
  const rows = songProviderRows(refs, options.toHref);
  const link = (p: MusicProvider) =>
    rows[p]?.href ??
    (p === "spotify" && song.spotifyTrackId
      ? spotifyTrackUrl(song.spotifyTrackId)
      : null) ??
    options.resolved?.[p] ??
    providerSearchUrl(p, song);
  return {
    spotify: link("spotify"),
    "youtube-music": link("youtube-music"),
    "apple-music": link("apple-music"),
  };
}

/** The canonical link for a Spotify track id. */
export const spotifyTrackUrl = (id: string): string =>
  `https://open.spotify.com/track/${id}`;

/**
 * The track id in an open.spotify.com track link (an intl- prefix and any
 * query string are allowed); null for other hosts, kinds and short links.
 */
export function spotifyTrackIdFromUrl(
  value: string | null | undefined,
): string | null {
  if (!value) return null;
  let u: URL;
  try {
    u = new URL(value.trim());
  } catch {
    return null;
  }
  if (
    u.protocol !== "https:" ||
    u.hostname.toLowerCase() !== "open.spotify.com"
  )
    return null;
  const m = /^\/(?:intl-[a-z]+\/)?track\/([A-Za-z0-9_-]+)\/?$/.exec(u.pathname);
  return m?.[1] ?? null;
}

/**
 * The Spotify track id derived from the first "Spotify" reference. A song with
 * that reference but no parseable link (a short link) has no id; only a song
 * without the reference falls back to the stored id.
 */
export function deriveSpotifyTrackId(
  refs: readonly LabeledValue[],
  fallback: string | null | undefined,
): string | null {
  const ref = spotifyReferenceUrl(refs);
  return ref === null ? (fallback ?? null) : spotifyTrackIdFromUrl(ref);
}

/** The first "YouTube" reference value, else the stored link. */
export function deriveYoutubeUrl(
  refs: readonly LabeledValue[],
  fallback: string | null | undefined,
): string | null {
  return youtubeReferenceUrl(refs) ?? fallback ?? null;
}

/** True for a https spotify.link short URL, which carries no track id. */
export function isSpotifyShortLink(value: string): boolean {
  try {
    const u = new URL(value.trim());
    return (
      u.protocol === "https:" && u.hostname.toLowerCase() === "spotify.link"
    );
  } catch {
    return false;
  }
}

/** True for an https link on one of the magic key's hosts (Ultimate Guitar also bans ports and credentials). */
export function validateMagicReferenceValue(
  entry: MagicReference,
  value: string,
): boolean {
  if (entry.key === "ultimateGuitar") {
    return (
      value.trim().toLowerCase().startsWith("https:") &&
      isUltimateGuitarUrl(value)
    );
  }
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === "https:" &&
      (entry.hosts as readonly string[]).includes(url.hostname.toLowerCase())
    );
  } catch {
    return false;
  }
}

/** Hosts whose links may seed a suggestion lookup; anything else is never sent on. */
export const SUGGESTION_SOURCE_HOSTS = [
  "open.spotify.com",
  "music.youtube.com",
  "www.youtube.com",
  "youtube.com",
  "youtu.be",
  "music.apple.com",
] as const;

/** True for https links on an allowed streaming host. */
export function isSuggestionSourceUrl(value: string): boolean {
  try {
    const url = new URL(value.trim());
    return (
      url.protocol === "https:" &&
      (SUGGESTION_SOURCE_HOSTS as readonly string[]).includes(url.hostname)
    );
  } catch {
    return false;
  }
}

export const suggestReferencesSchema = z.object({
  title: z.string().trim().max(300).optional(),
  artist: z.string().trim().max(300).optional(),
  /** A streaming link to the song; MusicLink resolves the others from it. */
  sourceUrl: z.string().trim().max(2048).optional(),
});
export type SuggestReferences = z.infer<typeof suggestReferencesSchema>;

export interface ReferenceSuggestion {
  key: SuggestibleKey;
  label: string;
  value: string;
}

/** The suggest-references response: chips for the form and per-provider links for the open button. */
export interface SuggestReferencesResult {
  suggestions: ReferenceSuggestion[];
  providerLinks: ProviderLinks;
}

export const importPlaylistSchema = z.object({
  url: z.string().trim().min(1).max(2048),
});
export type ImportPlaylist = z.infer<typeof importPlaylistSchema>;

/** Pre-import probe: same body as an import, nothing is started. */
export const checkPlaylistSchema = importPlaylistSchema;
export type CheckPlaylist = ImportPlaylist;

/**
 * `importable`: items are readable. `metadata-only`: the playlist exists but only
 * its owner and collaborators can read the items. `invalid`: not a playlist link or not found.
 */
export type PlaylistCheckStatus = "importable" | "metadata-only" | "invalid";

export interface PlaylistCheck {
  status: PlaylistCheckStatus;
  /** Present for `importable`, and for `metadata-only` when Spotify returned it. */
  name: string | null;
  /** Present for `importable` when Spotify reports it. */
  trackCount: number | null;
}

export type ImportStatus = "queued" | "running" | "completed" | "failed";

export interface ImportProgress {
  importId: string;
  status: ImportStatus;
  playlistName: string | null;
  total: number;
  done: number;
  added: number;
  /** Already in the library (or repeated in the playlist). */
  skipped: number;
  failed: number;
  /** Set once the import ends: failed imports carry a message. */
  error: string | null;
}

export const exportSetlistSchema = z.object({
  name: z.string().trim().min(1).max(100),
});
export type ExportSetlist = z.infer<typeof exportSetlistSchema>;

/** Library exports follow the given sort (default: recently added). */
export const exportLibrarySchema = exportSetlistSchema.extend({
  sort: songSortSchema.optional(),
});
export type ExportLibrary = z.infer<typeof exportLibrarySchema>;

export interface ExportResult {
  playlistId: string;
  playlistUrl: string;
  name: string;
  exported: number;
  /** Songs without a Spotify track, in export order. */
  skipped: { songId: string; title: string }[];
}

/** The row to resolve from: an allowed streaming link, Spotify first. */
export function sourceUrlOf(rows: { value: string }[]): string | null {
  const urls = rows.map((r) => r.value.trim()).filter(isSuggestionSourceUrl);
  return (
    urls.find((u) => new URL(u).hostname === "open.spotify.com") ??
    urls[0] ??
    null
  );
}

/** The link to resolve a song's other provider links from: Spotify first, then any allowed streaming link. */
export function providerSourceUrl(song: {
  references: { value: string }[];
  spotifyTrackId: string | null;
  youtubeUrl: string | null;
}): string | null {
  const fromRows = sourceUrlOf(song.references);
  if (fromRows && new URL(fromRows).hostname === "open.spotify.com") {
    return fromRows;
  }
  if (song.spotifyTrackId) return spotifyTrackUrl(song.spotifyTrackId);
  const yt = song.youtubeUrl?.trim();
  return fromRows ?? (yt && isSuggestionSourceUrl(yt) ? yt : null);
}
