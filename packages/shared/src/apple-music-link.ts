/** The catalog song an Apple Music link names, and the store it was copied from. */
export interface AppleMusicSongRef {
  storefront: string;
  songId: string;
}

/** A song link (`?i=` on an album, or `/song/`); null for albums, playlists and other hosts. */
export function appleMusicSongRef(
  value: string | null | undefined,
): AppleMusicSongRef | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "music.apple.com")
    return null;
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
