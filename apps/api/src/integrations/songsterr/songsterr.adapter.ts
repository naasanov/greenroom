import type { SongsterrCachedResult } from "@greenroom/db";

export const SONGSTERR = Symbol("SONGSTERR");

export type SongsterrResult = SongsterrCachedResult;

export interface SongsterrTokens {
  accessToken: string;
  /** Null when the reply does not rotate the refresh token. */
  refreshToken: string | null;
  expiresInSeconds: number;
}

export interface SongsterrRefreshInput {
  tokenEndpoint: string;
  clientId: string;
  refreshToken: string;
}

/** Network failure, timeout, unexpected status or unreadable reply. */
export class SongsterrUnavailableError extends Error {}

/** The access token was not accepted. */
export class SongsterrUnauthorizedError extends Error {}

/** The refresh token was not accepted; only a new sign-in helps. */
export class SongsterrInvalidGrantError extends Error {}

/** A search was turned down; the message is the sanitized reply. */
export class SongsterrRefusedError extends Error {
  constructor(
    detail: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(detail);
  }
}

export interface SongsterrAdapter {
  refresh(input: SongsterrRefreshInput): Promise<SongsterrTokens>;
  search(accessToken: string, query: string): Promise<SongsterrResult[]>;
}
