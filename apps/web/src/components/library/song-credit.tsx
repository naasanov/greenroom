import { SpotifyCredit, YoutubeCredit } from "@/components/app/provider-credit";
import { songSource, type SourcedSong } from "./song-source";

/** Cover art corners Spotify allows: 4px on phones, 8px on large screens. */
export const SONG_ART_RADIUS = "rounded-[4px] lg:rounded-[8px]";

/** The credit a song's art and details call for; nothing for typed songs. */
export function SongCredit({
  song,
  variant,
}: {
  song: SourcedSong;
  variant?: "icon" | "logo";
}) {
  const source = songSource(song);
  if (!source) return null;
  return source.provider === "spotify" ? (
    <SpotifyCredit href={source.href} variant={variant} />
  ) : (
    <YoutubeCredit href={source.href} variant={variant} />
  );
}
