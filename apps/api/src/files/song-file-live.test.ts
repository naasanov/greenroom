import assert from "node:assert/strict";
import { test } from "node:test";
import type { DriveFile } from "../integrations/index.js";
import { resolveLiveFiles, type LiveLookup } from "./song-file-live.js";

const file = (id: string, parentId: string | null, trashed = false) =>
  ({
    id,
    name: id,
    mimeType: "application/pdf",
    parentId,
    trashed,
  }) as DriveFile;

/** Stub lookup over a map of live files; records every call. */
function stub(
  files: DriveFile[],
  opts: { failListing?: boolean; deadFolders?: string[] } = {},
) {
  const calls: string[] = [];
  const lookup: LiveLookup = {
    async ancestry(id) {
      calls.push(`ancestry:${id}`);
      const f = files.find((x) => x.id === id);
      return f && !f.trashed && !opts.deadFolders?.includes(id) ? [f] : null;
    },
    async listChildren(id) {
      calls.push(`list:${id}`);
      if (opts.failListing) throw new Error("drive down");
      return files.filter((x) => x.parentId === id && !x.trashed);
    },
  };
  return { lookup, calls };
}

const auto = (id: string, source = "F") => ({
  driveFileId: id,
  sourceFolderId: source,
});

test("auto links share one listing and one folder check, however many there are", async () => {
  const files = [file("F", "root")];
  for (let i = 0; i < 50; i++) files.push(file(`f${i}`, "F"));
  const { lookup, calls } = stub(files);
  const live = await resolveLiveFiles(
    files.slice(1).map((f) => auto(f.id)),
    lookup,
  );
  assert.equal(live.size, 50);
  assert.equal(live.get("f7")?.id, "f7");
  assert.deepEqual(calls.sort(), ["ancestry:F", "list:F"]);
});

test("files missing from the listing take the per-file check", async () => {
  const files = [
    file("F", "root"),
    file("in", "F"),
    file("trashed", "F", true),
    file("moved", "other"),
    file("outside", null),
  ];
  const { lookup, calls } = stub(files);
  const live = await resolveLiveFiles(
    ["in", "trashed", "moved", "outside", "deleted"].map((id) => auto(id)),
    lookup,
  );
  assert.equal(live.get("in")?.id, "in");
  assert.equal(live.get("trashed"), null);
  assert.equal(live.get("moved")?.id, "moved");
  assert.equal(live.get("outside")?.id, "outside");
  assert.equal(live.get("deleted"), null);
  assert.equal(calls.filter((c) => c.startsWith("ancestry:")).length, 5);
});

test("hand links always take the per-file check", async () => {
  const { lookup, calls } = stub([file("a", "F"), file("b", "F", true)]);
  const live = await resolveLiveFiles(
    [
      { driveFileId: "a", sourceFolderId: null },
      { driveFileId: "b", sourceFolderId: null },
    ],
    lookup,
  );
  assert.equal(live.get("a")?.id, "a");
  assert.equal(live.get("b"), null);
  assert.deepEqual(calls.sort(), ["ancestry:a", "ancestry:b"]);
});

test("a dead source folder is never listed and its links fall back", async () => {
  const files = [file("F", "root"), file("x", "F")];
  const { lookup, calls } = stub(files, { deadFolders: ["F"] });
  const live = await resolveLiveFiles([auto("x")], lookup);
  assert.equal(calls.includes("list:F"), false);
  assert.equal(live.get("x")?.id, "x");
});

test("a failing listing does not break the read", async () => {
  const files = [file("F", "root"), file("x", "F")];
  const { lookup } = stub(files, { failListing: true });
  const failed: string[] = [];
  const live = await resolveLiveFiles([auto("x"), auto("y")], lookup, (id) =>
    failed.push(id),
  );
  assert.equal(live.get("x")?.id, "x");
  assert.equal(live.get("y"), null);
  assert.deepEqual(failed, ["F"]);
});

test("a transient ancestry failure rejects instead of reading as unavailable", async () => {
  const lookup: LiveLookup = {
    async ancestry() {
      throw new Error("drive unavailable");
    },
    async listChildren() {
      return [];
    },
  };
  await assert.rejects(
    resolveLiveFiles([{ driveFileId: "h", sourceFolderId: null }], lookup),
    /drive unavailable/,
  );
});
