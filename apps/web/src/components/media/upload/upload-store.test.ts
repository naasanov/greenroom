import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { QueryClient } from "@tanstack/react-query";
import { UploadStore, type UploadEntry } from "./upload-store";

const BAND = "11111111-1111-4111-8111-111111111111";
const GIG = "22222222-2222-4222-8222-222222222222";

interface Call {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

let calls: Call[];
let failCreate: boolean;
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
    assert.equal(entry(store, "a.txt").driveFolderId, "sub");
    assert.deepEqual(patches()[0]?.body, {
      ids: [done.sessionId],
      driveFolderId: "sub",
    });
    release();
    await until(() => store.getSnapshot().length === 0);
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
    await until(() => store.getSnapshot().length === 0);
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
    await until(() => store.getSnapshot().length === 0);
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
});
