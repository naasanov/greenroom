import assert from "node:assert/strict";
import { test } from "node:test";
import {
  pruneSelection,
  selectionScope,
  selectOnly,
  toggleAll,
} from "./media-selection";

const gallery = ["m1", "m2", "m3"];
const tray = ["up-1-a", "up-2-b"];
const set = (...ids: string[]) => new Set(ids);

test("scope is the tray while the tray has entries and no gallery item is selected", () => {
  const s = selectionScope(set(), tray, gallery);
  assert.equal(s.trayScope, true);
  assert.deepEqual(s.scopeIds, tray);
  assert.equal(s.allSelected, false);
});

test("scope follows a selected gallery item to the gallery", () => {
  const s = selectionScope(set("m2"), tray, gallery);
  assert.equal(s.trayScope, false);
  assert.deepEqual(s.scopeIds, gallery);
  assert.deepEqual(s.selectedIds, ["m2"]);
});

test("a selected tray entry keeps the tray scope even beside gallery items", () => {
  const s = selectionScope(set("m1", "up-1-a"), tray, gallery);
  assert.equal(s.trayScope, true);
  assert.equal(s.trayAllSelected, false);
});

test("scope is the gallery when the tray is empty", () => {
  const s = selectionScope(set(), [], gallery);
  assert.deepEqual(s.scopeIds, gallery);
  assert.equal(s.allSelected, false);
});

test("allSelected needs a non-empty scope with every id selected", () => {
  assert.equal(selectionScope(set(...tray), tray, gallery).allSelected, true);
  assert.equal(
    selectionScope(set(...tray), tray, gallery).trayAllSelected,
    true,
  );
  assert.equal(selectionScope(set(...gallery), [], gallery).allSelected, true);
  assert.equal(selectionScope(set(), [], []).allSelected, false);
});

test("toggleAll selects exactly the ids, then clears once they are all selected", () => {
  const first = toggleAll(set("m1"), gallery);
  assert.deepEqual([...first], gallery);
  assert.equal(toggleAll(first, gallery).size, 0);
});

test("toggleAll on an empty scope selects nothing", () => {
  assert.equal(toggleAll(set("m1"), []).size, 0);
});

test("selectOnly replaces the selection with the ids", () => {
  assert.deepEqual([...selectOnly(set("up-1-a"), gallery)], gallery);
});

test("selectOnly with no ids leaves an existing selection intact", () => {
  const prev = set("up-1-a");
  assert.equal(selectOnly(prev, []), prev);
});

test("pruneSelection drops tray keys that left the queue", () => {
  const next = pruneSelection(set("m1", "up-1-a", "up-2-b"), set("up-2-b"));
  assert.deepEqual([...next].sort(), ["m1", "up-2-b"]);
});

test("pruneSelection drops a selected upload that landed and was dismissed", () => {
  const selected = set("up-1-a");
  assert.equal(pruneSelection(selected, set()).size, 0);
});

test("pruneSelection returns the same set when nothing is stale", () => {
  const selected = set("m1", "up-1-a");
  assert.equal(pruneSelection(selected, set("up-1-a")), selected);
});
