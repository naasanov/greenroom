import { z } from "zod";

export const APPLE_MUSIC_ERROR_CODES = {
  unavailable: "APPLE_MUSIC_UNAVAILABLE",
  connectFailed: "APPLE_MUSIC_CONNECT_FAILED",
  loginRequired: "APPLE_MUSIC_LOGIN_REQUIRED",
  subscriptionRequired: "APPLE_MUSIC_SUBSCRIPTION_REQUIRED",
} as const;

/** Songs saved to one Apple Music playlist; each one can cost a catalog search. */
export const APPLE_MUSIC_PLAYLIST_MAX = 300;

export interface AppleMusicStatus {
  /** False when the server has no usable Apple Music settings; the UI then shows nothing. */
  available: boolean;
  connected: boolean;
  /** Fake integrations are on, so connecting never loads MusicKit. */
  fake: boolean;
}

/** A short-lived token for MusicKit in the browser, valid only on the web app's origin. */
export interface AppleMusicDeveloperToken {
  token: string;
}

export const connectAppleMusicSchema = z.object({
  userToken: z.string().trim().min(1).max(4096),
});
export type ConnectAppleMusic = z.infer<typeof connectAppleMusicSchema>;

/** The signed-in person's library playlists, as the import dialog lists them. */
export interface AppleMusicLibraryPlaylists {
  playlists: { id: string; name: string }[];
}

export interface AppleMusicExportResult {
  playlistId: string;
  playlistUrl: string;
  name: string;
  exported: number;
  /** Songs with no confident match in the person's catalog, in export order. */
  skipped: { songId: string; title: string }[];
  /** Songs beyond the playlist size cap that were not looked up. */
  leftOut: number;
}
