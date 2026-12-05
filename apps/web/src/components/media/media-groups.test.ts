import assert from "node:assert/strict";
import { test } from "node:test";
import type { MediaItem } from "@greenroom/shared";
import { groupMedia, type GroupedBy } from "./media-groups";

const item = (
  id: string,
  day: number,
  mimeType: string | null,
  songId: string | null = null,
) =>
  ({
    id,
    mimeType,
    songId,
    createdAt: new Date(2026, 0, day, 12).toISOString(),
  }) as MediaItem;

const items = [
  item("pdf", 3, "application/pdf"),
  item("mp3", 2, "audio/mpeg", "b"),
  item("png", 1, "image/png", "a"),
  item("mp4", 2, "video/mp4", "b"),
  item("unknown", 1, null),
];

const grouped = (by: GroupedBy) =>
  groupMedia(items, by, (id) => ({ a: "Alpha", b: "Beta" })[id]).map((g) => [
    g.name,
    g.items.map((i) => i.id),
  ]);

test("each view lists every item once, in ordered non-empty groups", () => {
  assert.deepEqual(grouped("type"), [
    ["Video", ["mp4"]],
    ["Images", ["png"]],
    ["Audio", ["mp3"]],
    ["Other", ["unknown", "pdf"]],
  ]);
  assert.deepEqual(grouped("song"), [
    ["Alpha", ["png"]],
    ["Beta", ["mp3", "mp4"]],
    ["No linked song", ["unknown", "pdf"]],
  ]);
  assert.deepEqual(grouped("date"), [
    ["Added Jan 1, 2026", ["png", "unknown"]],
    ["Added Jan 2, 2026", ["mp3", "mp4"]],
    ["Added Jan 3, 2026", ["pdf"]],
  ]);
});

test("deleted songs count as unlinked, but not before the list is in", () => {
  const counts = (title?: (id: string) => string | undefined) =>
    groupMedia(items, "song", title).map((g) => [g.name, g.items.length]);
  assert.deepEqual(
    counts((id) => (id === "a" ? "Alpha" : undefined)),
    [
      ["Alpha", 1],
      ["No linked song", 4],
    ],
  );
  assert.deepEqual(counts(), [
    ["Linked songs", 3],
    ["No linked song", 2],
  ]);
});
