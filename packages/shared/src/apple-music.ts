import { z } from "zod";

export const APPLE_MUSIC_ERROR_CODES = {
  unavailable: "APPLE_MUSIC_UNAVAILABLE",
  connectFailed: "APPLE_MUSIC_CONNECT_FAILED",
} as const;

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
