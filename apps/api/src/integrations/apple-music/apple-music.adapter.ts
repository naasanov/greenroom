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

/** One song of a playlist being imported. */
export interface AppleMusicTrack {
  /** Null for a library upload the catalog does not hold; it then has no link or cover. */
  catalogId: string | null;
  name: string;
  artistName: string | null;
  durationMs: number | null;
  artworkUrl: string | null;
  url: string | null;
}

export type AppleMusicLibraryPlaylistsResult =
  | { status: "ok"; playlists: { id: string; name: string }[] }
  | { status: "unauthorized" };

/** A playlist's name and songs in order. Music videos are left out. */
export type AppleMusicCatalogPlaylistResult =
  | { status: "ok"; name: string; tracks: AppleMusicTrack[] }
  | { status: "not-found" };

export type AppleMusicLibraryPlaylistResult =
  AppleMusicCatalogPlaylistResult | { status: "unauthorized" };

/** A playlist without its songs. The count is null when Apple does not say. */
export type AppleMusicCatalogSummaryResult =
  | { status: "ok"; name: string; trackCount: number | null }
  | { status: "not-found" };

export type AppleMusicLibrarySummaryResult =
  AppleMusicCatalogSummaryResult | { status: "unauthorized" };

export type AppleMusicCreatePlaylistResult =
  { status: "ok"; playlist: AppleMusicPlaylist } | { status: "unauthorized" };

export type AppleMusicAddTracksResult = { status: "ok" | "unauthorized" };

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
  /** Every playlist in the user's library. */
  libraryPlaylists(
    userToken: string,
  ): Promise<AppleMusicLibraryPlaylistsResult>;
  /** One library playlist. `storefront` is the user's, for song links. */
  libraryPlaylist(
    userToken: string,
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicLibraryPlaylistResult>;
  /** One public playlist of a store's catalog; needs no user sign-in. */
  catalogPlaylist(
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicCatalogPlaylistResult>;
  /** `libraryPlaylist` reduced to name and count, reading at most one page of songs. */
  libraryPlaylistSummary(
    userToken: string,
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicLibrarySummaryResult>;
  /** `catalogPlaylist` reduced to name and count, reading at most one page of songs. */
  catalogPlaylistSummary(
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicCatalogSummaryResult>;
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
