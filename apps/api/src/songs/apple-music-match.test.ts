import { test } from "node:test";
import assert from "node:assert/strict";
import {
  pickMatch,
  searchTerm,
  type MatchTarget,
} from "./apple-music-match.js";

const song = (
  name: string,
  artistName: string,
  seconds: number | null = 200,
  id = `${name}|${artistName}|${seconds}`,
) => ({
  id,
  name,
  artistName,
  durationMs: seconds === null ? null : seconds * 1000,
});

const target = (
  title: string,
  artist: string | null,
  durationSeconds: number | null = 200,
): MatchTarget => ({ title, artist, durationSeconds });

const matches: [string, MatchTarget, ReturnType<typeof song>][] = [
  ["exact", target("Skyline", "The Owls"), song("Skyline", "The Owls")],
  [
    "accents, case and a leading article",
    target("Señorita", "the owls"),
    song("SENORITA", "Owls"),
  ],
  [
    "a remaster suffix",
    target("Skyline", "Owls"),
    song("Skyline - 2011 Remaster", "Owls"),
  ],
  [
    "a featured artist",
    target("Skyline", "Owls"),
    song("Skyline (feat. Ana)", "Owls & Ana"),
  ],
  [
    "a title that contains a variant word",
    target("Live and Let Die", "Wings"),
    song("Live and Let Die", "Wings"),
  ],
  [
    "a length within tolerance",
    target("Skyline", "Owls"),
    song("Skyline", "Owls", 209),
  ],
  [
    "no length, exact artist",
    target("Skyline", "Owls", null),
    song("Skyline", "Owls", 500),
  ],
  [
    "no artist, close length",
    target("Skyline", null),
    song("Skyline", "Owls", 203),
  ],
];

const weak: [string, MatchTarget, ReturnType<typeof song>[]][] = [
  ["another title", target("Skyline", "Owls"), [song("Skylines", "Owls")]],
  ["another artist", target("Skyline", "Owls"), [song("Skyline", "Hawks")]],
  ["too long", target("Skyline", "Owls"), [song("Skyline", "Owls", 215)]],
  [
    "a live recording",
    target("Skyline", "Owls"),
    [song("Skyline (Live)", "Owls")],
  ],
  [
    "the studio take of a live song",
    target("Skyline - Live", "Owls"),
    [song("Skyline", "Owls")],
  ],
  [
    "no length and only a shared artist",
    target("Skyline", "Owls", null),
    [song("Skyline", "Owls & Ana")],
  ],
  [
    "no artist and no length",
    target("Skyline", null, null),
    [song("Skyline", "Owls")],
  ],
  [
    "no artist and two artists qualify",
    target("Skyline", null),
    [song("Skyline", "Owls"), song("Skyline", "Hawks")],
  ],
];

test("accepts confident matches", () => {
  for (const [name, wanted, candidate] of matches) {
    assert.equal(pickMatch(wanted, [candidate]), candidate, name);
  }
});

test("skips weak matches", () => {
  for (const [name, wanted, candidates] of weak) {
    assert.equal(pickMatch(wanted, candidates), null, name);
  }
});

test("prefers the closest length", () => {
  const far = song("Skyline", "Owls", 208);
  const near = song("Skyline", "Owls", 201);
  assert.equal(pickMatch(target("Skyline", "Owls"), [far, near]), near);
});

test("searches by the bare title and artist", () => {
  assert.equal(
    searchTerm(target("Skyline (Remastered) [Live] feat. Ana", "Owls")),
    "Skyline Owls",
  );
});
