import { test } from "node:test";
import assert from "node:assert/strict";
import { matchVersions } from "./songsterr.match.js";

const r = (
  songId: number,
  title: string,
  artist: string,
  instruments: string[] = [],
) => ({ songId, title, artist, instruments, url: `u${songId}` });

const ids = (v: { songId: number }[]) => v.map((x) => x.songId);

test("same artist and base title; exact title, then bass, then guitar", () => {
  const out = matchVersions(
    [
      r(1, "Wonderwall (Fingerstyle)", "Oasis", ["Acoustic Guitar (steel)"]),
      r(2, "WONDERwaLL (Oasis)", "Bring Me the Horizon", ["Drums"]),
      r(3, "Wonderwall [Bass]", "Oasis", ["Electric Bass (pick)"]),
      r(4, "Wonderwall", "Oasis", ["Drums"]),
      r(5, "Wonderwall - Remastered 2014", "Oasis"),
    ],
    "Wonderwall",
    "Oasis",
  );
  assert.deepEqual(ids(out), [4, 3, 1, 5]);
  assert.deepEqual(
    out.map((v) => [v.guitar, v.bass]),
    [
      [false, false],
      [false, true],
      [true, false],
      [false, false],
    ],
  );
});

test("a leading The is ignored and a song without an artist matches on title", () => {
  const results = [r(1, "Help", "The Beatles"), r(2, "Help", "Other")];
  assert.deepEqual(ids(matchVersions(results, "Help", "Beatles")), [1]);
  assert.deepEqual(ids(matchVersions(results, "Help", null)), [1, 2]);
});

test("parentheses at the start of a title stay part of it", () => {
  const results = [r(1, "(Don't Fear) The Reaper (Live)", "BOC")];
  assert.deepEqual(
    ids(matchVersions(results, "(Don't Fear) The Reaper", "BOC")),
    [1],
  );
  assert.deepEqual(ids(matchVersions(results, "The Reaper", "BOC")), []);
});

test("bass drum is not a bass part", () => {
  const [v] = matchVersions([r(1, "A", "B", ["Bass Drum"])], "A", "B");
  assert.equal(v!.bass, false);
});

test("the picker is capped", () => {
  const many = Array.from({ length: 20 }, (_, i) => r(i + 1, "A", "B"));
  assert.equal(matchVersions(many, "A", "B").length, 11);
});
