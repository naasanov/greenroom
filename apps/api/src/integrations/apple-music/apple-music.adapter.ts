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

export interface AppleMusicAdapter {
  /** False when the server's Apple Music settings are missing or unusable. */
  configured(): boolean;
  /** A short-lived developer token that only works from `origin`; null when not configured. */
  browserToken(origin: string): string | null;
  /** The country catalog of the user holding this token. */
  storefront(userToken: string): Promise<AppleMusicStorefrontResult>;
}
