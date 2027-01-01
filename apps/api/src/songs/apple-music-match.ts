import { normalizeText } from "./song-match.js";

export interface MatchTarget {
  title: string;
  artist: string | null;
  durationSeconds: number | null;
}

export interface MatchCandidate {
  id: string;
  name: string;
  artistName: string;
  durationMs: number | null;
}

const DURATION_TOLERANCE_S = 10;
// Without an artist to compare, the duration has to carry more of the match.
const NO_ARTIST_TOLERANCE_S = 5;

// A qualifier naming one of these is a different recording; both titles must agree.
const VARIANTS = [
  "live",
  "acoustic",
  "remix",
  "instrumental",
  "karaoke",
  "demo",
  "sped up",
  "slowed",
  "cover",
];
// Qualifiers that only describe the release, and are ignored.
const NOISE =
  /\b(feat|ft|featuring|with|remaster(ed)?|version|edit|mono|stereo|single|deluxe|anniversary)\b/i;
const VARIANT = new RegExp(`\\b(${VARIANTS.join("|")})\\b`, "gi");
const QUALIFIER = /\(([^()]*)\)|\[([^\][]*)\]|\s[-–]\s(.+)$/g;
const TRAILING_FEATURE = /\s(feat|ft|featuring)\.?\s.*$/i;

/** The title without release or recording qualifiers, and the recording kinds they named. */
export function splitTitle(title: string): { base: string; variants: string } {
  const variants = new Set<string>();
  const stripped = title
    .replace(
      QUALIFIER,
      (all, round?: string, square?: string, tail?: string) => {
        const text = round ?? square ?? tail ?? "";
        const kinds = text.match(VARIANT);
        for (const kind of kinds ?? []) variants.add(kind.toLowerCase());
        return kinds || NOISE.test(text) ? " " : all;
      },
    )
    .replace(TRAILING_FEATURE, "");
  return {
    base: normalizeText(stripped) || stripped.trim().toLowerCase(),
    variants: [...variants].sort().join(","),
  };
}

const artistKey = (name: string): string =>
  normalizeText(name.trim().replace(/^the\s+/i, ""));

/** Credited artists, the primary one first. */
function artists(credit: string): string[] {
  return credit
    .split(/,|&|;|\/|\s+(?:and|x|with|feat\.?|ft\.?|featuring)\s+/i)
    .map(artistKey)
    .filter(Boolean);
}

function sameArtist(a: string, b: string): boolean {
  if (artistKey(a) === artistKey(b)) return true;
  const [left, right] = [artists(a), artists(b)];
  return (
    (!!left[0] && right.includes(left[0])) ||
    (!!right[0] && left.includes(right[0]))
  );
}

/** Seconds apart, or null when either length is unknown. */
const gap = (target: MatchTarget, c: MatchCandidate): number | null =>
  target.durationSeconds && c.durationMs
    ? Math.abs(c.durationMs / 1000 - target.durationSeconds)
    : null;

/** The search term for a song: its title without qualifiers, then the artist. */
export function searchTerm(target: MatchTarget): string {
  const title = target.title
    .replace(/\([^()]*\)|\[[^\][]*\]/g, " ")
    .replace(TRAILING_FEATURE, "");
  return [title.trim() || target.title, target.artist ?? ""]
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The candidate that is confidently this song, else null. The title and recording
 * kind must agree. With an artist, the primary one must match and a known length
 * be within 10 s (the whole credit, if the length is unknown). Without one, the
 * length must be within 5 s and only one artist may qualify.
 */
export function pickMatch<T extends MatchCandidate>(
  target: MatchTarget,
  candidates: readonly T[],
): T | null {
  const want = splitTitle(target.title);
  const artist = target.artist?.trim() || null;
  const fits = candidates.filter((c) => {
    const got = splitTitle(c.name);
    if (got.base !== want.base || got.variants !== want.variants) return false;
    const apart = gap(target, c);
    if (!artist) return apart !== null && apart <= NO_ARTIST_TOLERANCE_S;
    if (apart === null) return artistKey(artist) === artistKey(c.artistName);
    return apart <= DURATION_TOLERANCE_S && sameArtist(artist, c.artistName);
  });
  if (!artist) {
    const primary = new Set(fits.map((c) => artists(c.artistName)[0]));
    if (primary.size > 1) return null;
  }
  // Closest length first; ties keep Apple's order.
  const distance = (c: T) => gap(target, c) ?? 0;
  return [...fits].sort((a, b) => distance(a) - distance(b))[0] ?? null;
}
