import assert from "node:assert/strict";
import { test } from "node:test";
import type { FileEntry } from "@greenroom/shared";
import { dragGroup } from "./drag-group";

const entry = (id: string): FileEntry => ({
  id,
  name: id,
  kind: "file",
  mimeType: null,
  sizeBytes: null,
  modifiedTime: "2026-01-01T00:00:00.000Z",
  thumbnailAvailable: false,
  isGigsRoot: false,
  isPhotosFolder: false,
  gig: null,
  songLinks: [],
});
const items = ["a", "b", "c"].map(entry);

test("dragging an unselected entry carries only that entry", () => {
  assert.deepEqual(
    dragGroup("a", items, new Set(["b"])).map((e) => e.id),
    ["a"],
  );
  assert.deepEqual(
    dragGroup("c", items, null).map((e) => e.id),
    ["c"],
  );
});

test("dragging a selected entry carries the whole selection in listing order", () => {
  assert.deepEqual(
    dragGroup("c", items, new Set(["c", "a"])).map((e) => e.id),
    ["a", "c"],
  );
});

test("an id that is not listed carries nothing", () => {
  assert.deepEqual(dragGroup("zzz", items, new Set()), []);
});

test("protected entries are left out of a dragged selection", () => {
  const withPhotos = [
    ...items,
    { ...entry("p"), kind: "folder" as const, isPhotosFolder: true },
  ];
  assert.deepEqual(
    dragGroup("c", withPhotos, new Set(["c", "p"])).map((e) => e.id),
    ["c"],
  );
});
