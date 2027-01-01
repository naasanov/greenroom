import { z } from "zod";

/** One Songsterr version of a song, as offered in the version picker. */
export interface SongsterrVersion {
  songId: number;
  title: string;
  artist: string;
  url: string;
  guitar: boolean;
  bass: boolean;
}

export interface SongsterrVersions {
  versions: SongsterrVersion[];
}

/** The link a song's Songsterr button opens. */
export interface SongsterrLink {
  /** Whether searches and new links are available for the band. */
  enabled: boolean;
  current: { url: string; title: string | null } | null;
  /** The band pasted the current link, so replacing it asks first. */
  custom: boolean;
}

export const SONGSTERR_INVALID_LINK = "SONGSTERR_INVALID_LINK";

/** A plain https tab link on www.songsterr.com without query or fragment, else null. */
export function songsterrTabUrl(value: string): string | null {
  try {
    const u = new URL(value.trim());
    const ok =
      u.protocol === "https:" &&
      u.hostname === "www.songsterr.com" &&
      !u.port &&
      !u.username &&
      !u.password &&
      /^\/a\/wsa\/[^/]+-s\d+(t\d+)?$/.test(u.pathname);
    return ok ? `${u.origin}${u.pathname}` : null;
  } catch {
    return null;
  }
}

export const songsterrLinkSchema = z.object({ url: z.string().max(500) });
