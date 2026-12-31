import type { SongsterrResult } from "./songsterr.adapter.js";

const MAX_RESULTS = 30;
const MAX_LINE = 2000;
const MAX_TEXT = 200;
const MAX_INSTRUMENTS = 40;

// `- "<title>" by <artist>: song_id <n>, <instrument>, ... <url>`
const LINE =
  /^\s*-\s*"(.*)" by (.+?): song_id (\d{1,12})(?:,\s*(.*?))?\s+(https:\/\/\S+)\s*$/;

/** Only plain https links to www.songsterr.com are ever shown. */
export function songsterrUrl(raw: string): string | null {
  try {
    const u = new URL(raw);
    const ok =
      u.protocol === "https:" &&
      u.hostname === "www.songsterr.com" &&
      !u.port &&
      !u.username &&
      !u.password;
    return ok ? u.toString() : null;
  } catch {
    return null;
  }
}

const clean = (s: string): string =>
  s
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "")
    .trim()
    .slice(0, MAX_TEXT);

/** Reads the search reply line by line; lines that do not fit are skipped. */
export function parseSongsterrResults(text: string): SongsterrResult[] {
  const out: SongsterrResult[] = [];
  for (const line of text.split("\n")) {
    if (out.length >= MAX_RESULTS) break;
    if (line.length > MAX_LINE) continue;
    const m = LINE.exec(line);
    if (!m) continue;
    const [, title, artist, id, instruments, link] = m;
    const url = songsterrUrl(link!);
    if (!url || !clean(title!)) continue;
    out.push({
      songId: Number(id),
      title: clean(title!),
      artist: clean(artist!),
      instruments: (instruments ?? "")
        .split(",")
        .map(clean)
        .filter(Boolean)
        .slice(0, MAX_INSTRUMENTS),
      url,
    });
  }
  return out;
}

/** A provider reply made safe to log: no control characters or token-like runs, length capped. */
export function sanitizeReply(text: string): string {
  return (
    text
      // eslint-disable-next-line no-control-regex
      .replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ")
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
      .replace(/[\w.~+/=-]{24,}/g, "[redacted]")
      .trim()
      .slice(0, 300)
  );
}
