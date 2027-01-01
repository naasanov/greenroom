/** The catalog song an Apple Music link names, and the store it was copied from. */
export interface AppleMusicSongRef {
  storefront: string;
  songId: string;
}

const parseAppleMusicUrl = (value: string): URL | null => {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  return url.protocol === "https:" && url.hostname === "music.apple.com"
    ? url
    : null;
};

/** Where a library playlist opens in the Apple Music web player and apps. */
export const appleMusicPlaylistUrl = (id: string): string =>
  `https://music.apple.com/library/playlist/${encodeURIComponent(id)}`;

/** The link for a catalog song id in one store. */
export const appleMusicSongUrl = (storefront: string, songId: string): string =>
  `https://music.apple.com/${storefront}/song/${songId}`;

/** A playlist link: one in the person's own library, or one in a store's catalog. */
export type AppleMusicPlaylistRef =
  | { kind: "library"; playlistId: string }
  | { kind: "catalog"; storefront: string; playlistId: string };

const BARE_HOST_RE = /^music\.apple\.com\//i;

/** Also takes a link pasted without its `https://`. */
export function appleMusicPlaylistRef(
  value: string | null | undefined,
): AppleMusicPlaylistRef | null {
  const text = value?.trim();
  const url = text
    ? parseAppleMusicUrl(BARE_HOST_RE.test(text) ? `https://${text}` : text)
    : null;
  if (!url) return null;
  const parts = url.pathname.split("/").filter(Boolean);
  const storefront = /^[a-z]{2}$/.test(parts[0] ?? "") ? parts.shift() : null;
  if (parts[0] === "library") {
    const id = parts[2];
    return parts.length === 3 &&
      parts[1] === "playlist" &&
      /^p\.[A-Za-z0-9_-]{1,100}$/.test(id!)
      ? { kind: "library", playlistId: id! }
      : null;
  }
  const id = parts.at(-1);
  return storefront &&
    parts[0] === "playlist" &&
    (parts.length === 2 || parts.length === 3) &&
    /^pl\.[A-Za-z0-9_-]{1,100}$/.test(id!)
    ? { kind: "catalog", storefront, playlistId: id! }
    : null;
}

/** A song link (`?i=` on an album, or `/song/`); null for albums, playlists and other hosts. */
export function appleMusicSongRef(
  value: string | null | undefined,
): AppleMusicSongRef | null {
  const url = value ? parseAppleMusicUrl(value) : null;
  if (!url) return null;
  const [, storefront, kind, ...rest] = url.pathname
    .replace(/\/+$/, "")
    .split("/");
  if (!storefront || !/^[a-z]{2}$/.test(storefront)) return null;
  const songId =
    kind === "song"
      ? rest.at(-1)
      : kind === "album"
        ? url.searchParams.get("i")
        : null;
  return songId && /^\d{1,20}$/.test(songId) ? { storefront, songId } : null;
}
