import {
  SONGS,
  USERS,
  driveFileSongLinks,
  mediaItems,
  uploadSessions,
} from "@greenroom/db";
import type { APIRequestContext } from "@playwright/test";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import {
  BAND,
  FakeDrive,
  anon,
  clientFor,
  setupDrive,
} from "./api-media-helpers.js";
import {
  CHUNK,
  GIG,
  bytes,
  createUpload,
  sessionUrl,
} from "./api-uploads-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const FILES_UPLOADS = `/bands/${BAND}/files/uploads`;

interface FSess {
  id: string;
  gigId: string | null;
  status: string;
  bytesReceived: number;
  totalBytes: number;
  fileName: string;
  folderId: string | null;
  songId: string | null;
  driveFolderId: string | null;
  item: unknown;
  file?: {
    id: string;
    name: string;
    mimeType: string | null;
    sizeBytes: number | null;
  } | null;
}

function body(data: Buffer, over: Record<string, unknown> = {}) {
  return {
    fileName: "notes.txt",
    mimeType: "text/plain",
    totalBytes: data.length,
    fingerprint: `notes.txt:${data.length}:1`,
    folderId: "root",
    ...over,
  };
}

async function create(
  api: APIRequestContext,
  data: Buffer,
  over: Record<string, unknown> = {},
): Promise<FSess> {
  const res = await api.post(FILES_UPLOADS, { data: body(data, over) });
  expect(res.status(), await res.text()).toBe(200);
  return res.json();
}

async function put(
  api: APIRequestContext,
  id: string,
  data: Buffer,
  start: number,
  end: number,
) {
  return api.put(sessionUrl(id), {
    data: data.subarray(start, end),
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Range": `bytes ${start}-${end - 1}/${data.length}`,
    },
  });
}

async function send(
  api: APIRequestContext,
  id: string,
  data: Buffer,
  from: number,
  to = data.length,
): Promise<FSess> {
  let last: FSess | undefined;
  for (let s = from; s < to; s += CHUNK) {
    const res = await put(api, id, data, s, Math.min(s + CHUNK, to));
    expect(res.status(), await res.text()).toBe(200);
    last = await res.json();
  }
  return last!;
}

async function setup(testApi: TestApi) {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  const root = status.folderId as string;
  return { ava, fake, root };
}

test("multi-chunk upload into root and a nested folder, any mime type", async ({
  testApi,
  db,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const data = bytes(CHUNK * 2 + 99, 5);
  const s = await create(ava, data, {
    fileName: "mix.zip",
    mimeType: "application/zip",
    fingerprint: "zip",
  });
  expect(s).toMatchObject({
    gigId: null,
    status: "pending",
    bytesReceived: 0,
    totalBytes: data.length,
    item: null,
  });
  const mid = await (await put(ava, s.id, data, 0, CHUNK)).json();
  expect(mid).toMatchObject({ status: "uploading", bytesReceived: CHUNK });
  const done = await send(ava, s.id, data, CHUNK);
  expect(done).toMatchObject({ status: "complete", item: null });
  expect(done.file).toMatchObject({
    name: "mix.zip",
    mimeType: "application/zip",
    sizeBytes: data.length,
  });
  const inRoot = (await fake.byName("mix.zip"))!;
  expect(inRoot.id).toBe(done.file!.id);
  expect(inRoot.parentId).toBe(root);
  expect(await fake.content(inRoot.id)).toEqual(data);

  const album = await fake.external({
    action: "folder",
    name: "Album",
    parentId: root,
  });
  const deep = await fake.external({
    action: "folder",
    name: "Demos",
    parentId: album.id,
  });
  const d2 = bytes(CHUNK + 7, 6);
  const s2 = await create(ava, d2, {
    fileName: "take1.bin",
    mimeType: "application/x-weird",
    fingerprint: "take1",
    folderId: deep.id,
  });
  const done2 = await send(ava, s2.id, d2, 0);
  expect(done2.status).toBe("complete");
  const f2 = (await fake.byName("take1.bin"))!;
  expect(f2.parentId).toBe(deep.id);
  expect(await fake.content(f2.id)).toEqual(d2);

  // PATCH rename works; folderId is a gig-media concept.
  const renamed = await ava.patch(sessionUrl(s2.id), {
    data: { fileName: "take-one.bin" },
  });
  expect(renamed.status()).toBe(200);
  expect((await renamed.json()).file.name).toBe("take-one.bin");
  expect((await fake.byName("take-one.bin"))!.id).toBe(f2.id);
  const moved = await ava.patch(sessionUrl(s2.id), {
    data: { folderId: "00000000-0000-4000-8000-000000000000" },
  });
  expect(moved.status()).toBe(422);
  expect((await moved.json()).code).toBe("FILES_USE_GIG_MEDIA");

  // No media rows were created.
  expect(await db.select().from(mediaItems)).toHaveLength(0);
});

test("a Drive outage while checking the target is a retryable 503, not 404", async ({
  testApi,
  db,
}) => {
  const { ava, fake } = await setup(testApi);
  const data = bytes(1000);
  await fake.failGetFile();
  try {
    const res = await ava.post(FILES_UPLOADS, { data: body(data) });
    expect(res.status()).toBe(503);
    expect((await res.json()).code).toBe("DRIVE_UNAVAILABLE");
  } finally {
    await fake.clearFailures();
  }
  expect(await db.select().from(uploadSessions)).toHaveLength(0);
  const ok = await ava.post(FILES_UPLOADS, { data: body(data) });
  expect(ok.status()).toBe(200);
});

test("gig folders and anything under them are 422, outside the root is 404", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const data = bytes(1000);
  const sub = await ava.post(`/bands/${BAND}/gigs/${GIG}/media/folders`, {
    data: { name: "Stage" },
  });
  expect(sub.status()).toBe(201);
  const files = await fake.files();
  const gigFolder = files.find((f) => /^\d\d-\d\d-\d\d /.test(f.name))!;
  const stage = files.find((f) => f.name === "Stage")!;

  for (const folderId of [gigFolder.id, stage.id]) {
    const res = await ava.post(FILES_UPLOADS, {
      data: body(data, { folderId, fingerprint: folderId }),
    });
    expect(res.status()).toBe(422);
    expect((await res.json()).code).toBe("FILES_USE_GIG_MEDIA");
  }

  const outside = await fake.external({
    action: "folder",
    name: "Elsewhere",
    parentId: "root",
  });
  for (const folderId of [outside.id, "nope-not-an-id"]) {
    const res = await ava.post(FILES_UPLOADS, {
      data: body(data, { folderId, fingerprint: folderId }),
    });
    expect(res.status()).toBe(404);
  }
  // A file id is not a folder.
  const file = await fake.external({
    action: "add",
    name: "x.txt",
    parentId: root,
    content: "x",
    mimeType: "text/plain",
  });
  const asFolder = await ava.post(FILES_UPLOADS, {
    data: body(data, { folderId: file.id }),
  });
  expect(asFolder.status()).toBe(404);

  const huge = await ava.post(FILES_UPLOADS, {
    data: body(data, { totalBytes: 11 * 1024 ** 3 }),
  });
  expect(huge.status()).toBe(422);
  expect((await huge.json()).code).toBe("UPLOAD_TOO_LARGE");
});

test("resume by fingerprint, skip when complete, cancel, interrupt", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const api = await anon();
  const folder = await fake.external({
    action: "folder",
    name: "Stems",
    parentId: root,
  });
  const data = bytes(CHUNK * 4, 8);
  const over = {
    fingerprint: "stems",
    fileName: "kick.wav",
    folderId: folder.id,
  };
  const s = await create(ava, data, over);
  await send(ava, s.id, data, 0, CHUNK);

  const half = CHUNK / 2;
  await api.post(`/__test__/media/uploads/${s.id}/interrupt`, {
    data: { acceptBytes: half },
  });
  const failed = await put(ava, s.id, data, CHUNK, CHUNK * 2);
  expect(failed.status()).toBe(502);
  expect(await failed.json()).toMatchObject({
    code: "UPLOAD_DRIVE_ERROR",
    bytesReceived: CHUNK + half,
  });

  const resumed = await create(ava, data, over);
  expect(resumed).toMatchObject({
    id: s.id,
    status: "uploading",
    bytesReceived: CHUNK + half,
  });
  // Same fingerprint in another folder is a different upload.
  const elsewhere = await create(
    ava,
    data,
    over && { ...over, folderId: "root" },
  );
  expect(elsewhere.id).not.toBe(s.id);

  const done = await send(ava, s.id, data, resumed.bytesReceived);
  expect(done.status).toBe("complete");
  const file = (await fake.files()).find(
    (f) => f.name === "kick.wav" && f.parentId === folder.id,
  )!;
  expect(await fake.content(file.id)).toEqual(data);

  const skipped = await create(ava, data, over);
  expect(skipped).toMatchObject({ id: s.id, status: "complete" });
  expect(skipped.file!.id).toBe(file.id);
  expect(
    (await fake.files()).filter((f) => f.name === "kick.wav" && !f.trashed),
  ).toHaveLength(1);

  // A cancelled session blocks chunks and the next create starts fresh.
  const c = await create(ava, data, { fingerprint: "c", fileName: "c.wav" });
  const cancelled = await ava.delete(sessionUrl(c.id));
  expect((await cancelled.json()).status).toBe("cancelled");
  const blocked = await put(ava, c.id, data, 0, CHUNK);
  expect(blocked.status()).toBe(409);
  expect(await blocked.json()).toMatchObject({ code: "UPLOAD_NOT_ACTIVE" });
  const again = await create(ava, data, {
    fingerprint: "c",
    fileName: "c.wav",
  });
  expect(again.id).not.toBe(c.id);
});

test("list mine, gig list ignores files sessions, membership checks", async ({
  testApi,
  db,
}) => {
  const { ava } = await setup(testApi);
  const ben = await clientFor(testApi, USERS.ben.email);
  const a = bytes(CHUNK + 1, 31);
  const b = bytes(CHUNK + 2, 32);
  const sa = await create(ava, a, { fingerprint: "a", fileName: "a.txt" });
  await send(ava, sa.id, a, 0);
  const sb = await create(ava, b, { fingerprint: "b", fileName: "b.txt" });
  await send(ava, sb.id, b, 0, CHUNK);
  const sc = await create(ava, a, { fingerprint: "c", fileName: "c.txt" });
  await ava.delete(sessionUrl(sc.id));
  await create(ben, a, { fingerprint: "a", fileName: "ben.txt" });

  const list = (await (
    await ava.get(FILES_UPLOADS + "?mine=1")
  ).json()) as FSess[];
  expect(list.map((s) => s.fileName)).toEqual(["b.txt", "a.txt"]);
  expect(list[1]!.file).toMatchObject({ name: "a.txt" });
  expect(list[0]).toMatchObject({ status: "uploading", file: null });

  const gigList = await (
    await ava.get(`/bands/${BAND}/gigs/${GIG}/uploads?mine=1`)
  ).json();
  expect(gigList).toEqual([]);

  expect(await db.select().from(mediaItems)).toHaveLength(0);
  const rows = await db
    .select()
    .from(uploadSessions)
    .where(eq(uploadSessions.id, sa.id));
  expect(rows[0]).toMatchObject({ gigId: null, status: "complete" });

  const outsider = await clientFor(testApi, "outsider@example.com");
  expect((await outsider.post(FILES_UPLOADS, { data: body(a) })).status()).toBe(
    404,
  );
  expect((await outsider.get(FILES_UPLOADS + "?mine=1")).status()).toBe(404);
  // Another member cannot touch Ava's session.
  expect((await ben.get(sessionUrl(sa.id))).status()).toBe(404);
  expect((await ben.delete(sessionUrl(sb.id))).status()).toBe(404);
});

test("unlinked Drive is 409", async ({ testApi }) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const res = await ava.post(FILES_UPLOADS, { data: body(bytes(10)) });
  expect(res.status()).toBe(409);
  expect((await res.json()).code).toBe("GOOGLE_NOT_LINKED");
});

const songFiles = async (api: APIRequestContext, songId: string) =>
  (await (await api.get(`/bands/${BAND}/songs/${songId}/files`)).json()) as {
    driveFileId: string;
  }[];

const patchUpload = (api: APIRequestContext, id: string, data: object) =>
  api.patch(sessionUrl(id), { data });

test("driveFolderId before completion lands the file in that folder, after completion moves it", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const a = await fake.external({
    action: "folder",
    name: "A",
    parentId: root,
  });
  const b = await fake.external({
    action: "folder",
    name: "B",
    parentId: root,
  });
  const d1 = bytes(CHUNK + 5, 7);
  const s1 = await create(ava, d1, { fileName: "one.bin", fingerprint: "one" });
  expect(s1.driveFolderId).toBe(root);
  const res = await patchUpload(ava, s1.id, { driveFolderId: a.id });
  expect(res.status(), await res.text()).toBe(200);
  expect((await res.json()).driveFolderId).toBe(a.id);
  const done = await send(ava, s1.id, d1, 0);
  expect(done).toMatchObject({ status: "complete", driveFolderId: a.id });
  expect((await fake.byName("one.bin"))!.parentId).toBe(a.id);

  const moved = await patchUpload(ava, s1.id, { driveFolderId: b.id });
  expect(moved.status()).toBe(200);
  expect((await moved.json()).driveFolderId).toBe(b.id);
  expect((await fake.byName("one.bin"))!.parentId).toBe(b.id);
  const again = await patchUpload(ava, s1.id, { driveFolderId: "root" });
  expect(again.status()).toBe(200);
  expect((await fake.byName("one.bin"))!.parentId).toBe(root);
});

test("driveFolderId validates the target and gig sessions refuse it", async ({
  testApi,
  db,
}) => {
  const { ava, fake } = await setup(testApi);
  await ava.post(`/bands/${BAND}/gigs/${GIG}/media/folders`, {
    data: { name: "Stage" },
  });
  const gigFolder = (await fake.files()).find((f) =>
    /^\d\d-\d\d-\d\d /.test(f.name),
  )!;
  const outside = await fake.external({
    action: "folder",
    name: "Elsewhere",
    parentId: "root",
  });
  const s = await create(ava, bytes(100), { fingerprint: "v" });
  const gig = await patchUpload(ava, s.id, { driveFolderId: gigFolder.id });
  expect(gig.status()).toBe(422);
  expect((await gig.json()).code).toBe("FILES_USE_GIG_MEDIA");
  expect(
    (await patchUpload(ava, s.id, { driveFolderId: outside.id })).status(),
  ).toBe(404);
  const media = await patchUpload(ava, s.id, {
    folderId: "00000000-0000-4000-8000-000000000000",
  });
  expect(media.status()).toBe(422);
  expect((await media.json()).code).toBe("FILES_USE_GIG_MEDIA");

  const g = await createUpload(ava, bytes(10), { fingerprint: "g" });
  const refused = await patchUpload(ava, g.id, {
    driveFolderId: "root",
  });
  expect(refused.status()).toBe(422);
  expect((await refused.json()).code).toBe("FILES_USE_GIG_MEDIA");
  const row = (await db.select().from(uploadSessions)).find(
    (r) => r.id === s.id,
  )!;
  expect(row.targetDriveFolderId).toBe(s.driveFolderId);
});

test("songId links the finished file, swaps after completion, keeps other links, null clears", async ({
  testApi,
  db,
}) => {
  const { ava } = await setup(testApi);
  const data = bytes(CHUNK + 3, 8);
  const s = await create(ava, data, { fileName: "s.bin", fingerprint: "s" });
  const set = await patchUpload(ava, s.id, { songId: SONGS.skyline.id });
  expect(set.status(), await set.text()).toBe(200);
  expect((await set.json()).songId).toBe(SONGS.skyline.id);
  expect(await songFiles(ava, SONGS.skyline.id)).toHaveLength(0);
  const done = await send(ava, s.id, data, 0);
  const fileId = done.file!.id;
  expect(
    (await songFiles(ava, SONGS.skyline.id)).map((f) => f.driveFileId),
  ).toEqual([fileId]);

  // An unrelated hand link on the same file survives every change.
  const other = await ava.put(`/bands/${BAND}/files/items/${fileId}/songs`, {
    data: { songIds: [SONGS.skyline.id, SONGS.paperPlanes.id] },
  });
  expect(other.status(), await other.text()).toBe(200);
  // A rename carries over to every link's stored name.
  await patchUpload(ava, s.id, { fileName: "renamed.bin" });
  const names = async (songId: string) =>
    (await db.select().from(driveFileSongLinks))
      .filter((l) => l.songId === songId)
      .map((l) => l.name);
  expect(await names(SONGS.paperPlanes.id)).toEqual(["renamed.bin"]);
  const swap = await patchUpload(ava, s.id, { songId: SONGS.lowTide.id });
  expect(swap.status(), await swap.text()).toBe(200);
  expect(await songFiles(ava, SONGS.skyline.id)).toHaveLength(0);
  expect(await songFiles(ava, SONGS.lowTide.id)).toHaveLength(1);
  expect(await songFiles(ava, SONGS.paperPlanes.id)).toHaveLength(1);

  const cleared = await patchUpload(ava, s.id, { songId: null });
  expect((await cleared.json()).songId).toBeNull();
  expect(await songFiles(ava, SONGS.lowTide.id)).toHaveLength(0);
  expect(await songFiles(ava, SONGS.paperPlanes.id)).toHaveLength(1);
});

test("bulk patch sets driveFolderId and songId on Files sessions", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const dest = await fake.external({
    action: "folder",
    name: "Dest",
    parentId: root,
  });
  const d1 = bytes(500, 1);
  const d2 = bytes(600, 2);
  const s1 = await create(ava, d1, { fileName: "b1.bin", fingerprint: "b1" });
  const s2 = await create(ava, d2, { fileName: "b2.bin", fingerprint: "b2" });
  const res = await ava.patch(`/bands/${BAND}/uploads`, {
    data: {
      ids: [s1.id, s2.id],
      driveFolderId: dest.id,
      songId: SONGS.skyline.id,
    },
  });
  expect(res.status(), await res.text()).toBe(200);
  const rows = (await res.json()) as FSess[];
  expect(rows.map((r) => r.driveFolderId)).toEqual([dest.id, dest.id]);
  await send(ava, s1.id, d1, 0);
  await send(ava, s2.id, d2, 0);
  expect((await fake.byName("b1.bin"))!.parentId).toBe(dest.id);
  expect((await fake.byName("b2.bin"))!.parentId).toBe(dest.id);
  expect(await songFiles(ava, SONGS.skyline.id)).toHaveLength(2);
});

test("songId must be a live song of this band, before and after completion", async ({
  testApi,
  db,
}) => {
  const { ava } = await setup(testApi);
  const data = bytes(CHUNK + 3, 9);
  const s = await create(ava, data, { fileName: "g.bin", fingerprint: "g" });

  // A soft-deleted song is refused like a missing one and nothing is stored.
  const gone = await ava.post(`/bands/${BAND}/songs`, {
    data: { title: "Gone", artist: "Nobody" },
  });
  const goneId = ((await gone.json()) as { id: string }).id;
  expect((await ava.delete(`/bands/${BAND}/songs/${goneId}`)).status()).toBe(
    200,
  );
  const missing = await patchUpload(ava, s.id, {
    songId: "00000000-0000-4000-8000-000000000000",
  });
  expect(missing.status()).toBe(422);
  const deleted = await patchUpload(ava, s.id, { songId: goneId });
  expect(deleted.status()).toBe(422);
  expect(await deleted.json()).toMatchObject({ message: "Song not found" });
  const bulk = await ava.patch(`/bands/${BAND}/uploads`, {
    data: { ids: [s.id], songId: goneId },
  });
  expect(bulk.status()).toBe(422);

  // Another band's song is refused too.
  const otherBand = await (
    await ava.post("/bands", { data: { name: "Other Band" } })
  ).json();
  const foreign = await (
    await ava.post(`/bands/${otherBand.id}/songs`, {
      data: { title: "Foreign", artist: "Elsewhere" },
    })
  ).json();
  const cross = await patchUpload(ava, s.id, { songId: foreign.id });
  expect(cross.status()).toBe(422);

  const row = (await db.select().from(uploadSessions)).find(
    (r) => r.id === s.id,
  )!;
  expect(row.songId).toBeNull();
  const done = await send(ava, s.id, data, 0);
  expect(done.status).toBe("complete");
  expect(await db.select().from(driveFileSongLinks)).toHaveLength(0);

  // The same checks apply once the file is finished.
  expect((await patchUpload(ava, s.id, { songId: goneId })).status()).toBe(422);
  expect((await patchUpload(ava, s.id, { songId: foreign.id })).status()).toBe(
    422,
  );
});

test("a driveFolderId from another band's Drive is refused", async ({
  testApi,
}) => {
  const { ava, fake } = await setup(testApi);
  const s = await create(ava, bytes(100), { fingerprint: "x" });
  // A folder outside this band's Files root is what another band's folder is.
  const foreign = await fake.external({
    action: "folder",
    name: "Other Band Files",
    parentId: "root",
  });
  const res = await patchUpload(ava, s.id, { driveFolderId: foreign.id });
  expect(res.status()).toBe(404);
  const bulk = await ava.patch(`/bands/${BAND}/uploads`, {
    data: { ids: [s.id], driveFolderId: foreign.id },
  });
  expect(bulk.status()).toBe(404);
});
