export const APPLE_MUSIC = Symbol("APPLE_MUSIC");

/** `unauthorized` means Apple refused the user token, so the person has to sign in again. */
export type AppleMusicStorefrontResult =
  { status: "ok"; storefront: string } | { status: "unauthorized" };

/** Apple kept refusing the server's developer token. The user's sign-in is not at fault. */
export class AppleMusicTokenRejectedError extends Error {
  constructor() {
    super("Apple Music refused the developer token");
    this.name = "AppleMusicTokenRejectedError";
  }
}

export interface AppleMusicSong {
  id: string;
  name: string;
  artistName: string;
  durationMs: number | null;
}

export interface AppleMusicPlaylist {
  id: string;
  name: string;
  url: string;
}

export type AppleMusicCreatePlaylistResult =
  { status: "ok"; playlist: AppleMusicPlaylist } | { status: "unauthorized" };

export type AppleMusicAddTracksResult = { status: "ok" | "unauthorized" };

/** Where a library playlist opens in the Apple Music web player and apps. */
export const appleMusicPlaylistUrl = (id: string): string =>
  `https://music.apple.com/library/playlist/${encodeURIComponent(id)}`;

export interface AppleMusicAdapter {
  /** False when the server's Apple Music settings are missing or unusable. */
  configured(): boolean;
  /** A short-lived developer token that only works from `origin`; null when not configured. */
  browserToken(origin: string): string | null;
  /** The country catalog of the user holding this token. */
  storefront(userToken: string): Promise<AppleMusicStorefrontResult>;
  /** The songs among `ids` that this country's catalog holds. */
  songsByIds(storefront: string, ids: string[]): Promise<AppleMusicSong[]>;
  /** This country's release of a song id from another catalog, if there is one. */
  equivalentSong(
    storefront: string,
    songId: string,
  ): Promise<AppleMusicSong | null>;
  searchSongs(storefront: string, term: string): Promise<AppleMusicSong[]>;
  /** An empty playlist in the user's library. */
  createPlaylist(
    userToken: string,
    input: { name: string; description: string },
  ): Promise<AppleMusicCreatePlaylistResult>;
  /** Appends catalog songs, in order, to a library playlist. */
  addTracks(
    userToken: string,
    playlistId: string,
    songIds: string[],
  ): Promise<AppleMusicAddTracksResult>;
}
