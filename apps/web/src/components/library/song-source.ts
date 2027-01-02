import { spotifyTrackUrl, youtubeVideoId } from "@greenroom/shared";

export interface SourcedSong {
  imageUrl: string | null;
  spotifyTrackId: string | null;
  youtubeUrl: string | null;
  /** Set on search and link candidates, which know where they came from. */
  source?: "spotify" | "youtube";
}

export interface SongSource {
  provider: "spotify" | "youtube";
  /** The link back to the song on that service. */
  href: string;
}

const onDomain = (url: string | null, ...domains: string[]): boolean => {
  if (!url) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return domains.some((d) => host === d || host.endsWith(`.${d}`));
  } catch {
    return false;
  }
};

/** The video id in a YouTube link, else in a thumbnail address. */
const videoId = (song: SourcedSong): string | null =>
  youtubeVideoId(song.youtubeUrl) ??
  /\/vi(?:_webp)?\/([\w-]{11})\//.exec(song.imageUrl ?? "")?.[1] ??
  null;

/**
 * The service whose cover art or details a song shows, or null. A YouTube
 * thumbnail wins, including one that stands in for missing art.
 */
export function songSource(song: SourcedSong): SongSource | null {
  const id = videoId(song);
  if (
    song.source === "youtube" ||
    onDomain(song.imageUrl, "ytimg.com") ||
    (!song.imageUrl && id)
  ) {
    return {
      provider: "youtube",
      href: id
        ? `https://www.youtube.com/watch?v=${id}`
        : "https://www.youtube.com",
    };
  }
  const fromSpotify =
    onDomain(song.imageUrl, "scdn.co", "spotifycdn.com") ||
    (!!song.spotifyTrackId && !onDomain(song.imageUrl, "mzstatic.com"));
  if (!fromSpotify) return null;
  return {
    provider: "spotify",
    href: song.spotifyTrackId
      ? spotifyTrackUrl(song.spotifyTrackId)
      : "https://open.spotify.com",
  };
}
