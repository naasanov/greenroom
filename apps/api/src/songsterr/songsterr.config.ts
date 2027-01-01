import { Logger } from "@nestjs/common";

export interface SongsterrConfig {
  refreshToken: string;
  clientId: string;
  tokenEndpoint: string;
}

const log = new Logger("SongsterrConfig");
let warned = false;

/** The token endpoint receives the refresh token, so only https on songsterr.com is accepted. */
export function isSongsterrTokenEndpoint(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      u.protocol === "https:" &&
      (u.hostname === "songsterr.com" ||
        u.hostname.endsWith(".songsterr.com")) &&
      !u.port &&
      !u.username &&
      !u.password
    );
  } catch {
    return false;
  }
}

/** Read per request; null (feature off) unless all three values are present and valid. */
export function songsterrConfig(
  env: NodeJS.ProcessEnv = process.env,
): SongsterrConfig | null {
  const refreshToken = env.SONGSTERR_REFRESH_TOKEN?.trim();
  const clientId = env.SONGSTERR_CLIENT_ID?.trim();
  const tokenEndpoint = env.SONGSTERR_TOKEN_ENDPOINT?.trim();
  if (!refreshToken && !clientId && !tokenEndpoint) return null;
  if (
    !refreshToken ||
    !clientId ||
    !tokenEndpoint ||
    !isSongsterrTokenEndpoint(tokenEndpoint)
  ) {
    if (!warned) {
      warned = true;
      log.warn("Songsterr is off: its settings are incomplete or invalid");
    }
    return null;
  }
  return { refreshToken, clientId, tokenEndpoint };
}
