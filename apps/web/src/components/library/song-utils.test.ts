import assert from "node:assert/strict";
import { test } from "node:test";
import type { ReferenceSuggestion } from "@greenroom/shared";
import { orderChipsByUsage, rankSuggestions } from "./song-utils";

const chip = (label: string) => ({ label });
const labels = (chips: { label: string }[]) => chips.map((c) => c.label);

test("a higher Ultimate Guitar count puts it before YouTube Music", () => {
  const out = orderChipsByUsage(
    [chip("YouTube Music"), chip("Ultimate Guitar")],
    [
      { label: "YouTube Music", count: 2 },
      { label: "Ultimate Guitar", count: 5 },
    ],
  );
  assert.deepEqual(labels(out), ["Ultimate Guitar", "YouTube Music"]);
});

test("ties follow whitelist order with Ultimate Guitar last", () => {
  const out = orderChipsByUsage(
    [chip("Ultimate Guitar"), chip("Apple Music"), chip("Spotify")],
    [
      { label: "Ultimate Guitar", count: 3 },
      { label: "Apple Music", count: 3 },
      { label: "Spotify", count: 3 },
    ],
  );
  assert.deepEqual(labels(out), ["Spotify", "Apple Music", "Ultimate Guitar"]);
});

test("zero counts keep whitelist order", () => {
  const out = orderChipsByUsage(
    [chip("Ultimate Guitar"), chip("YouTube"), chip("Spotify")],
    [
      { label: "Spotify", count: 0 },
      { label: "YouTube", count: 0 },
    ],
  );
  assert.deepEqual(labels(out), ["Spotify", "YouTube", "Ultimate Guitar"]);
});

test("a label missing from the counts counts as zero", () => {
  const out = orderChipsByUsage(
    [chip("Spotify"), chip("YouTube"), chip("Ultimate Guitar")],
    [{ label: "youtube ", count: 1 }],
  );
  assert.deepEqual(labels(out), ["YouTube", "Spotify", "Ultimate Guitar"]);
});

test("rankSuggestions drops present references and orders by count", () => {
  const suggestions: ReferenceSuggestion[] = [
    { key: "spotify", label: "Spotify", value: "https://open.spotify.com/t/1" },
    {
      key: "youtube",
      label: "YouTube",
      value: "https://www.youtube.com/watch?v=1",
    },
  ];
  const tags = [
    { label: "YouTube", count: 4 },
    { label: "Spotify", count: 1 },
  ];
  assert.deepEqual(
    labels(
      rankSuggestions(
        suggestions,
        [{ label: "Spotify", value: "https://open.spotify.com/t/1" }],
        tags,
      ),
    ),
    ["YouTube"],
  );
  assert.deepEqual(labels(rankSuggestions(suggestions, [], tags)), [
    "YouTube",
    "Spotify",
  ]);
});

test("rankSuggestions never lists YouTube Music or Apple Music", () => {
  const stale = [
    {
      key: "youtubeMusic",
      label: "YouTube Music",
      value: "https://music.youtube.com/watch?v=1",
    },
    {
      key: "appleMusic",
      label: "Apple Music",
      value: "https://music.apple.com/s/1",
    },
  ] as unknown as ReferenceSuggestion[];
  assert.deepEqual(rankSuggestions(stale, [], []), []);
});
