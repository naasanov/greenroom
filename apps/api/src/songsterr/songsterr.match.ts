import type { SongsterrVersion } from "@greenroom/shared";
import type { SongsterrResult } from "../integrations/index.js";
import { normalizeText } from "../songs/song-match.js";

export const MAX_VERSIONS = 11;

// Trailing "(...)", "[...]" and "- Remastered 2011" style additions.
const SUFFIXES = [
  /\s*(\([^()]*\)|\[[^[\]]*\])\s*$/,
  /\s+-\s+[^-]*\b(remaster(ed)?|live|version|edit|mix|mono|stereo|acoustic)\b[^-]*$/i,
];

const key = (s: string): string => normalizeText(s) || s.trim().toLowerCase();

function baseTitle(title: string): string {
  let out = title;
  for (let before = ""; before !== out;) {
    before = out;
    for (const suffix of SUFFIXES) out = out.replace(suffix, "");
  }
  return key(out.trim() ? out : title);
}

const artistKey = (artist: string): string =>
  key(artist.replace(/^\s*the\s+/i, ""));

const hasGuitar = (instruments: string[]) =>
  instruments.some((i) => /guitar/i.test(i) && !/\bbass\b/i.test(i));
const hasBass = (instruments: string[]) =>
  instruments.some((i) => /\bbass\b(?!\s*drum)/i.test(i));

/**
 * Versions of this song: same artist (when the song names one) and same title without
 * suffixes. The exact title comes first, then versions with bass, then with guitar.
 */
export function matchVersions(
  results: SongsterrResult[],
  title: string,
  artist: string | null,
): SongsterrVersion[] {
  const wantTitle = baseTitle(title);
  const wantArtist = artist?.trim() ? artistKey(artist) : null;
  const exact = key(title);
  const score = (v: SongsterrVersion) =>
    (key(v.title) === exact ? 4 : 0) + (v.bass ? 2 : 0) + (v.guitar ? 1 : 0);
  const seen = new Set<number>();
  return results
    .filter((r) => {
      const fits =
        baseTitle(r.title) === wantTitle &&
        (!wantArtist || artistKey(r.artist) === wantArtist);
      if (!fits || seen.has(r.songId)) return false;
      seen.add(r.songId);
      return true;
    })
    .map((r) => ({
      songId: r.songId,
      title: r.title,
      artist: r.artist,
      url: r.url,
      guitar: hasGuitar(r.instruments),
      bass: hasBass(r.instruments),
    }))
    .sort((a, b) => score(b) - score(a))
    .slice(0, MAX_VERSIONS);
}
