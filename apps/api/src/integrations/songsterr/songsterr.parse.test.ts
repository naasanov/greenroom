import { test } from "node:test";
import assert from "node:assert/strict";
import { parseSongsterrResults, sanitizeReply } from "./songsterr.parse.js";

const URL1 = "https://www.songsterr.com/a/wsa/x-tab-s2";

test("parses title, artist, id, instruments and link", () => {
  const [r] = parseSongsterrResults(
    `- "Hello, Goodbye (Take 2)" by The Beatles: song_id 2, Violin, Acoustic Guitar (steel) ${URL1}`,
  );
  assert.deepEqual(r, {
    songId: 2,
    title: "Hello, Goodbye (Take 2)",
    artist: "The Beatles",
    instruments: ["Violin", "Acoustic Guitar (steel)"],
    url: URL1,
  });
});

test("keeps quotes inside a title and allows no instruments", () => {
  const [r] = parseSongsterrResults(
    `- "Say "Hi" by me" by Band: song_id 7 ${URL1}`,
  );
  assert.equal(r!.title, 'Say "Hi" by me');
  assert.equal(r!.artist, "Band");
  assert.deepEqual(r!.instruments, []);
});

test("skips junk and links off www.songsterr.com", () => {
  const lines = [
    "Results:",
    `- "A" by B: song_id x, Drums ${URL1}`,
    '- "A" by B: song_id 1, Drums https://evil.example/a',
    '- "A" by B: song_id 1, Drums https://www.songsterr.com.evil.example/a',
    '- "A" by B: song_id 1, Drums https://user@www.songsterr.com/a',
    '- "A" by B: song_id 1, Drums http://www.songsterr.com/a',
    '- "A" by B: song_id 1, Drums javascript:alert(1)',
  ];
  assert.deepEqual(parseSongsterrResults(lines.join("\n")), []);
});

test("sanitizeReply drops control characters and token-like runs", () => {
  const out = sanitizeReply(
    "limit\u0007 reached\nfor abcdefghijklmnopqrstuvwxyz012345",
  );
  assert.equal(out, "limit  reached for [redacted]");
});
