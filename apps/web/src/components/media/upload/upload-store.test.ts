import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { QueryClient } from "@tanstack/react-query";
import type { UploadSession } from "@greenroom/shared";
import { fileFingerprint } from "@/lib/uploader";
import {
  UploadStore,
  type FilesUploadEntry,
  type GigUploadEntry,
  type UploadEntry,
} from "./upload-store";

const BAND = "11111111-1111-4111-8111-111111111111";
const GIG = "22222222-2222-4222-8222-222222222222";

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

let calls: Call[];
let failCreate: boolean;
let failPatch: boolean;
/** Chunk PUTs for files with these names wait until released. */
let held: Map<string, Promise<void>>;
let names: Map<string, string>;
const realFetch = globalThis.fetch;

const session = (id: string, gigId: string | null, status: string) => ({
  id,
  gigId,
  status,
  bytesReceived: status === "complete" ? 5 : 0,
  totalBytes: 5,
  chunkSize: 8,
  fileName: names.get(id),
  mimeType: "text/plain",
  fingerprint: "f",
  folderId: null,
  songId: null,
  driveFolderId: null,
  createdAt: new Date(0).toISOString(),
  item: null,
});

beforeEach(() => {
  process.env.NEXT_PUBLIC_API_URL = "http://api.test";
  calls = [];
  failCreate = false;
  failPatch = false;
  held = new Map();
  names = new Map();
  let seq = 0;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname;
    const method = init.method!;
    const body =
      typeof init.body === "string"
        ? (JSON.parse(init.body) as Record<string, unknown>)
        : null;
    calls.push({ method, path, body });
    const gigId = path.includes("/gigs/") ? GIG : null;
    if (method === "POST") {
      if (failCreate) return Response.json({}, { status: 500 });
      const id = `33333333-3333-4333-8333-33333333333${++seq}`;
      names.set(id, body!.fileName as string);
      return Response.json(session(id, gigId, "pending"));
    }
    if (method === "PATCH" && failPatch) {
      return Response.json({ message: "no" }, { status: 422 });
    }
    if (method === "PUT") {
      const id = path.split("/").pop()!;
      await held.get(names.get(id)!);
      return Response.json(session(id, null, "complete"));
    }
    return Response.json({});
  }) as typeof fetch;
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

const qc = {
  invalidateQueries: async () => {},
} as unknown as QueryClient;

const file = (name: string) =>
  new File(["hello"], name, { type: "text/plain", lastModified: 1 });

const hold = (name: string) => {
  let release!: () => void;
  held.set(name, new Promise<void>((r) => (release = r)));
  return release;
};

async function until(check: () => boolean) {
  for (let i = 0; i < 200; i++) {
    if (check()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  assert.fail("condition never held");
}

const entry = (store: UploadStore, name: string): UploadEntry =>
  store.getSnapshot().find((e) => e.fileName === name)!;

const gigEntry = (store: UploadStore, name: string): GigUploadEntry => {
  const e = entry(store, name);
  assert.equal(e.kind, "gig");
  return e as GigUploadEntry;
};

const filesEntry = (store: UploadStore, name: string): FilesUploadEntry => {
  const e = entry(store, name);
  assert.equal(e.kind, "files");
  return e as FilesUploadEntry;
};

const serverSession = (
  id: string,
  f: File,
  status: UploadSession["status"],
): UploadSession =>
  ({
    ...session(id, GIG, status),
    fileName: f.name,
    fingerprint: fileFingerprint(f),
    bytesReceived: status === "complete" ? 5 : 2,
  }) as UploadSession;

const patches = () => calls.filter((c) => c.method === "PATCH");

describe("UploadStore", () => {
  it("leaves finished gig entries alone when patched", async () => {
    const store = new UploadStore(qc);
    store.add(BAND, GIG, [file("a.txt")]);
    await until(() => entry(store, "a.txt").status === "done");
    store.patch([entry(store, "a.txt").key], { fileName: "b.txt" });
    assert.equal(entry(store, "a.txt").fileName, "a.txt");
    assert.equal(patches().length, 0);
  });

  it("edits a finished Files entry on its session while the batch runs", async () => {
    const release = hold("slow.txt");
    const store = new UploadStore(qc);
    store.addToFolder(BAND, "root", [file("a.txt"), file("slow.txt")]);
    await until(() => entry(store, "a.txt").status === "done");
    const done = entry(store, "a.txt");
    store.patch([done.key], { driveFolderId: "sub" });
    assert.equal(filesEntry(store, "a.txt").driveFolderId, "sub");
    assert.deepEqual(patches()[0]?.body, {
      ids: [done.sessionId],
      driveFolderId: "sub",
    });
    release();
    await until(() => entry(store, "slow.txt").status === "done");
    assert.equal(store.getSnapshot().length, 2);
  });

  it("retries a Files upload in the folder chosen for it", async () => {
    failCreate = true;
    const store = new UploadStore(qc);
    store.addToFolder(BAND, "root", [file("a.txt")]);
    await until(() => entry(store, "a.txt").status === "error");
    const { key } = entry(store, "a.txt");
    store.patch([key], { driveFolderId: "sub" });
    failCreate = false;
    store.retry(key);
    await until(() => entry(store, "a.txt").status === "done");
    const created = calls.filter((c) => c.method === "POST");
    assert.deepEqual(
      created.map((c) => c.body?.folderId),
      ["root", "sub"],
    );
  });

  it("skips a queued duplicate only for the folder it is headed to", async () => {
    const release = hold("a.txt");
    const store = new UploadStore(qc);
    store.addToFolder(BAND, "root", [file("a.txt")]);
    store.addToFolder(BAND, "root", [file("a.txt")]);
    assert.equal(store.getSnapshot().length, 1);
    store.patch([store.getSnapshot()[0]!.key], { driveFolderId: "sub" });
    store.addToFolder(BAND, "root", [file("a.txt")]);
    assert.equal(store.getSnapshot().length, 2);
    release();
    await until(() => store.getSnapshot().every((e) => e.status === "done"));
  });

  it("keeps finished Files entries until they are dismissed", async () => {
    const store = new UploadStore(qc);
    store.addToFolder(BAND, "root", [file("a.txt"), file("b.txt")]);
    await until(() => store.getSnapshot().every((e) => e.status === "done"));
    assert.equal(store.getSnapshot().length, 2);
    store.patch([entry(store, "a.txt").key], { songId: "song-1" });
    assert.equal(entry(store, "a.txt").songId, "song-1");
    assert.deepEqual(patches().at(-1)?.body, {
      ids: [entry(store, "a.txt").sessionId],
      songId: "song-1",
    });
    store.dismiss(store.getSnapshot().map((e) => e.key));
    assert.equal(store.getSnapshot().length, 0);
  });

  it("reverts a rejected edit of a finished Files entry and shows an error", async () => {
    const store = new UploadStore(qc);
    store.addToFolder(BAND, "root", [file("a.txt")]);
    await until(() => entry(store, "a.txt").status === "done");
    const { key } = entry(store, "a.txt");
    failPatch = true;
    store.patch([key], { driveFolderId: "sub", songId: "song-1" });
    assert.equal(filesEntry(store, "a.txt").driveFolderId, "sub");
    await until(() => entry(store, "a.txt").patchError !== null);
    const e = filesEntry(store, "a.txt");
    assert.equal(e.driveFolderId, null);
    assert.equal(e.songId, null);
    assert.equal(e.status, "done");
    failPatch = false;
    store.patch([key], { songId: "song-2" });
    assert.equal(entry(store, "a.txt").patchError, null);
  });

  it("reverts a rejected rename and an edit queued before the session existed", async () => {
    failPatch = true;
    const release = hold("a.txt");
    const store = new UploadStore(qc);
    store.addToFolder(BAND, "root", [file("a.txt")]);
    const key = store.getSnapshot()[0]!.key;
    // No session exists yet, so this edit is sent once the session is created.
    store.patch([key], { fileName: "b.txt", songId: "song-1" });
    assert.equal(store.getSnapshot()[0]!.fileName, "b.txt");
    await until(() => store.getSnapshot()[0]!.patchError !== null);
    const queued = store.getSnapshot()[0]!;
    assert.equal(queued.fileName, "a.txt");
    assert.equal(queued.songId, null);
    release();
    await until(() => entry(store, "a.txt").status === "done");

    store.patch([key], { fileName: "c.txt" });
    await until(() => store.getSnapshot()[0]!.patchError !== null);
    assert.equal(store.getSnapshot()[0]!.fileName, "a.txt");
  });

  it("skips a queued duplicate gig upload", async () => {
    const release = hold("a.txt");
    const store = new UploadStore(qc);
    store.add(BAND, GIG, [file("a.txt")]);
    store.add(BAND, GIG, [file("a.txt")]);
    assert.equal(store.getSnapshot().length, 1);
    release();
    await until(() => entry(store, "a.txt").status === "done");
  });

  it("creates entries of the surface's own kind with its own fields", async () => {
    const release = hold("g.txt");
    const store = new UploadStore(qc);
    store.add(BAND, GIG, [file("g.txt")]);
    store.addToFolder(BAND, "root", [file("f.txt")]);
    const g = gigEntry(store, "g.txt");
    assert.equal(g.gigId, GIG);
    assert.equal(g.folderId, null);
    assert.equal(g.placed, false);
    assert.equal("driveFolderId" in g, false);
    assert.equal("filesFolderId" in g, false);
    const f = filesEntry(store, "f.txt");
    assert.equal(f.filesFolderId, "root");
    assert.equal(f.driveFolderId, null);
    assert.equal("gigId" in f, false);
    assert.equal("placed" in f, false);
    release();
    await until(() => store.getSnapshot().every((e) => e.status === "done"));
  });

  it("uses the gig and Files endpoints of each entry's kind", async () => {
    const store = new UploadStore(qc);
    store.add(BAND, GIG, [file("g.txt")]);
    store.addToFolder(BAND, "root", [file("f.txt")]);
    await until(() => store.getSnapshot().every((e) => e.status === "done"));
    const posts = calls.filter((c) => c.method === "POST");
    const gig = posts.find((c) => c.body?.fileName === "g.txt")!;
    const files = posts.find((c) => c.body?.fileName === "f.txt")!;
    assert.equal(gig.path, `/bands/${BAND}/gigs/${GIG}/uploads`);
    assert.equal(files.path, `/bands/${BAND}/files/uploads`);
    assert.equal(files.body?.folderId, "root");
  });

  it("does not treat a gig upload and a Files upload of the same file as duplicates", async () => {
    const release = hold("a.txt");
    const store = new UploadStore(qc);
    store.add(BAND, GIG, [file("a.txt")]);
    store.addToFolder(BAND, "root", [file("a.txt")]);
    assert.equal(store.getSnapshot().length, 2);
    release();
    await until(() => store.getSnapshot().every((e) => e.status === "done"));
  });

  it("places a gig entry when it is given a folder, and reverts a rejected one", async () => {
    failPatch = true;
    const release = hold("a.txt");
    const store = new UploadStore(qc);
    store.add(BAND, GIG, [file("a.txt")]);
    const { key } = entry(store, "a.txt");
    store.patch([key], { folderId: "folder-1" });
    assert.equal(gigEntry(store, "a.txt").folderId, "folder-1");
    assert.equal(gigEntry(store, "a.txt").placed, true);
    await until(() => entry(store, "a.txt").patchError !== null);
    assert.equal(gigEntry(store, "a.txt").folderId, null);
    assert.equal(gigEntry(store, "a.txt").placed, false);
    release();
    await until(() => entry(store, "a.txt").status === "done");
  });

  it("restores only unfinished sessions as re-add entries without a file", () => {
    const store = new UploadStore(qc);
    const a = file("a.txt");
    const b = file("b.txt");
    store.restore(BAND, GIG, [
      serverSession("44444444-4444-4444-8444-444444444441", a, "uploading"),
      serverSession("44444444-4444-4444-8444-444444444442", b, "complete"),
    ]);
    assert.equal(store.getSnapshot().length, 1);
    const e = gigEntry(store, "a.txt");
    assert.equal(e.status, "readd");
    assert.equal(e.restored, true);
    assert.equal(e.file, null);
    assert.equal(e.sent, 2);
    assert.equal(e.placed, false);
    assert.equal(e.sessionId, "44444444-4444-4444-8444-444444444441");
    // A second restore of the same sessions adds nothing.
    store.restore(BAND, GIG, [
      serverSession("44444444-4444-4444-8444-444444444441", a, "uploading"),
    ]);
    assert.equal(store.getSnapshot().length, 1);
  });

  it("does not restore sessions that were dismissed or cancelled", () => {
    const store = new UploadStore(qc);
    const a = file("a.txt");
    const id = "44444444-4444-4444-8444-444444444443";
    store.restore(BAND, GIG, [serverSession(id, a, "pending")]);
    store.cancel([entry(store, "a.txt").key]);
    assert.equal(store.getSnapshot().length, 0);
    store.restore(BAND, GIG, [serverSession(id, a, "pending")]);
    assert.equal(store.getSnapshot().length, 0);
  });

  it("re-adding the picked file revives a restored entry in place", async () => {
    const store = new UploadStore(qc);
    const a = file("a.txt");
    store.restore(BAND, GIG, [
      serverSession("44444444-4444-4444-8444-444444444444", a, "uploading"),
    ]);
    const key = entry(store, "a.txt").key;
    store.add(BAND, GIG, [a]);
    assert.equal(store.getSnapshot().length, 1);
    assert.equal(entry(store, "a.txt").key, key);
    assert.equal(gigEntry(store, "a.txt").restored, true);
    await until(() => entry(store, "a.txt").status === "done");
  });
});
