import { GIG_IDS, SONGS, USERS } from "@greenroom/db";
import type { APIRequestContext } from "@playwright/test";
import { inflateRawSync } from "node:zlib";
import { expect, test } from "../src/fixtures.js";
import { BAND, FakeDrive, clientFor, setupDrive } from "./api-media-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const FILES = `/bands/${BAND}/files`;
const moveUrl = `${FILES}/items/move`;
const zipUrl = `${FILES}/zip`;
const itemUrl = (id: string) => `${FILES}/items/${id}`;
const GDOC = "application/vnd.google-apps.document";
const codeOf = async (res: { json(): Promise<{ code?: string }> }) =>
  (await res.json()).code;

// Minimal zip reader: walks the central directory and reads stored or deflated entries.
function listZip(buf: Buffer): Record<string, string> {
  let eocd = buf.length - 22;
  while (eocd >= 0 && buf.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw new Error("zip: end of central directory not found");
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  const out: Record<string, string> = {};
  for (let i = 0; i < count; i++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error("zip: bad entry");
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLen);
    const dataStart =
      localOffset +
      30 +
      buf.readUInt16LE(localOffset + 26) +
      buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(dataStart, dataStart + compSize);
    out[name] = (method === 8 ? inflateRawSync(raw) : raw).toString();
    pos += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

async function setup(testApi: {
  seed(name: "band"): Promise<unknown>;
  login: Parameters<typeof clientFor>[0]["login"];
}) {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  return { ava, fake, status, root: status.folderId as string };
}

const parentOf = async (fake: FakeDrive, id: string) =>
  (await fake.files()).find((f) => f.id === id)?.parentId;

/** Creates a gig folder through the gig media routes and returns its Drive id. */
async function gigFolder(ava: APIRequestContext, fake: FakeDrive) {
  await ava.post(`/bands/${BAND}/gigs/${GIG_IDS.upcomingClub}/media/folders`, {
    data: { name: "Stage" },
  });
  return (await fake.byName("Stage"))!.parentId!;
}

test("move: files and folders change Drive parent, are validated first, and report unchanged", async ({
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
  const deep = await fake.external({
    action: "folder",
    name: "Deep",
    parentId: a.id,
  });
  const f1 = await fake.external({
    action: "add",
    name: "one.txt",
    parentId: root,
    content: "1",
  });
  const f2 = await fake.external({
    action: "add",
    name: "two.txt",
    parentId: a.id,
    content: "2",
  });

  // A file and a folder move together; the Files root is addressable as "root".
  const res = await ava.post(moveUrl, {
    data: { ids: [f1.id, deep.id], folderId: b.id },
  });
  expect(res.status()).toBe(200);
  expect(await res.json()).toEqual({ moved: 2, unchanged: 0 });
  expect(await parentOf(fake, f1.id)).toBe(b.id);
  expect(await parentOf(fake, deep.id)).toBe(b.id);

  const back = await ava.post(moveUrl, {
    data: { ids: [f1.id, f2.id], folderId: "root" },
  });
  expect(await back.json()).toEqual({ moved: 2, unchanged: 0 });
  expect(await parentOf(fake, f2.id)).toBe(root);
  // Already in the destination is a no-op without a Drive call.
  await fake.calls(true);
  const same = await ava.post(moveUrl, {
    data: { ids: [f1.id], folderId: "root" },
  });
  expect(await same.json()).toEqual({ moved: 0, unchanged: 1 });
  expect(await fake.calls()).not.toContain("move");

  // Listing reflects the move.
  const list = await (await ava.get(`${FILES}/folder/${b.id}`)).json();
  expect(list.items.map((i: { name: string }) => i.name)).toEqual(["Deep"]);

  // One bad id in the batch changes nothing.
  const bad = await ava.post(moveUrl, {
    data: { ids: [f1.id, "nope-not-an-id"], folderId: a.id },
  });
  expect(bad.status()).toBe(404);
  expect(await parentOf(fake, f1.id)).toBe(root);
  expect(
    (await ava.post(moveUrl, { data: { ids: [], folderId: a.id } })).status(),
  ).toBe(400);
});

test("move: rejects itself, descendants, gig folders, protected entries, and targets outside the root", async ({
  testApi,
}) => {
  const { ava, fake, status, root } = await setup(testApi);
  const a = await fake.external({
    action: "folder",
    name: "A",
    parentId: root,
  });
  const sub = await fake.external({
    action: "folder",
    name: "Sub",
    parentId: a.id,
  });
  const file = await fake.external({
    action: "add",
    name: "doc.txt",
    parentId: root,
    content: "x",
  });
  const gigId = await gigFolder(ava, fake);
  const inGig = await fake.external({
    action: "add",
    name: "clip.txt",
    parentId: gigId,
    content: "x",
  });
  const outside = await fake.external({ action: "folder", name: "Elsewhere" });
  const move = (ids: string[], folderId: string) =>
    ava.post(moveUrl, { data: { ids, folderId } });

  // Into itself or a descendant.
  for (const target of [a.id, sub.id]) {
    const res = await move([a.id], target);
    expect(res.status()).toBe(422);
    expect(await codeOf(res)).toBe("FILES_MOVE_INVALID_TARGET");
  }
  expect(await parentOf(fake, a.id)).toBe(root);

  // Gig folders take media from the gig page; Gigs root and Profile photos are not destinations.
  const intoGig = await move([file.id], gigId);
  expect(intoGig.status()).toBe(422);
  expect(await codeOf(intoGig)).toBe("FILES_USE_GIG_MEDIA");
  for (const target of [status.gigsFolderId, status.photosFolderId]) {
    const res = await move([file.id], target);
    expect(res.status()).toBe(422);
    expect(await codeOf(res)).toBe("FILES_MOVE_INVALID_TARGET");
  }
  // Media inside a gig folder stays there.
  const out = await move([inGig.id], a.id);
  expect(out.status()).toBe(422);
  expect(await codeOf(out)).toBe("FILES_USE_GIG_MEDIA");

  // Locked entries cannot move.
  for (const id of [root, status.gigsFolderId, status.photosFolderId, gigId]) {
    const res = await move([id], a.id);
    expect(res.status()).toBe(409);
    expect(await codeOf(res)).toBe("FILES_MOVE_PROTECTED");
  }

  // Outside the root, trashed, or not a folder.
  const gone = await move([file.id], outside.id);
  expect(gone.status()).toBe(422);
  expect(await codeOf(gone)).toBe("FILES_OUTSIDE_ROOT");
  expect((await move([outside.id], a.id)).status()).toBe(404);
  const notFolder = await move([a.id], file.id);
  expect(notFolder.status()).toBe(422);
  expect(await codeOf(notFolder)).toBe("DRIVE_NOT_A_FOLDER");
  await fake.external({ action: "trash", fileId: sub.id });
  expect((await move([file.id], sub.id)).status()).toBe(422);

  expect(await parentOf(fake, file.id)).toBe(root);
  expect(await parentOf(fake, inGig.id)).toBe(gigId);
});

test("move: non-members get 404 and a Drive outage is a retryable 503 that changes nothing", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const a = await fake.external({
    action: "folder",
    name: "A",
    parentId: root,
  });
  const file = await fake.external({
    action: "add",
    name: "doc.txt",
    parentId: root,
    content: "x",
  });
  const outsider = await clientFor(testApi, "outsider@example.com");
  expect(
    (
      await outsider.post(moveUrl, { data: { ids: [file.id], folderId: a.id } })
    ).status(),
  ).toBe(404);

  await fake.failGetFile();
  try {
    const res = await ava.post(moveUrl, {
      data: { ids: [file.id], folderId: a.id },
    });
    expect(res.status()).toBe(503);
    expect(await codeOf(res)).toBe("DRIVE_UNAVAILABLE");
  } finally {
    await fake.clearFailures();
  }
  expect(await parentOf(fake, file.id)).toBe(root);
});

test("move: song links survive and folder-added links follow the poller's rules", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const linked = await fake.external({
    action: "folder",
    name: "Linked",
    parentId: root,
  });
  const plain = await fake.external({
    action: "folder",
    name: "Plain",
    parentId: root,
  });
  const other = await fake.external({
    action: "folder",
    name: "Other Linked",
    parentId: root,
  });
  const inLinked = await fake.external({
    action: "add",
    name: "auto.txt",
    parentId: linked.id,
    content: "a",
  });
  const hand = await fake.external({
    action: "add",
    name: "hand.txt",
    parentId: root,
    content: "h",
  });
  await ava.put(`${itemUrl(linked.id)}/songs`, {
    data: { songIds: [SONGS.skyline.id] },
  });
  await ava.put(`${itemUrl(other.id)}/songs`, {
    data: { songIds: [SONGS.paperPlanes.id] },
  });
  await ava.put(`${itemUrl(hand.id)}/songs`, {
    data: { songIds: [SONGS.skyline.id] },
  });
  const filesOf = async (songId: string) =>
    (await (await ava.get(`/bands/${BAND}/songs/${songId}/files`)).json()) as {
      driveFileId: string;
      parentId: string | null;
      sourceFolderId: string | null;
      available: boolean;
    }[];
  expect(
    (await filesOf(SONGS.skyline.id)).find(
      (f) => f.driveFileId === inLinked.id,
    ),
  ).toMatchObject({ sourceFolderId: linked.id, parentId: linked.id });

  // A hand link keeps working and points at the new parent; the Drive id is unchanged.
  await ava.post(moveUrl, { data: { ids: [hand.id], folderId: plain.id } });
  expect(
    (await filesOf(SONGS.skyline.id)).find((f) => f.driveFileId === hand.id),
  ).toMatchObject({
    sourceFolderId: null,
    parentId: plain.id,
    available: true,
  });

  // Out of a linked folder into an unlinked one drops the auto link at once.
  await ava.post(moveUrl, { data: { ids: [inLinked.id], folderId: plain.id } });
  expect(
    (await filesOf(SONGS.skyline.id)).some(
      (f) => f.driveFileId === inLinked.id,
    ),
  ).toBe(false);
  // Into another linked folder attaches that folder's songs.
  await ava.post(moveUrl, { data: { ids: [inLinked.id], folderId: other.id } });
  expect(
    (await filesOf(SONGS.paperPlanes.id)).find(
      (f) => f.driveFileId === inLinked.id,
    ),
  ).toMatchObject({ sourceFolderId: other.id, parentId: other.id });
  expect(
    (await filesOf(SONGS.skyline.id)).some(
      (f) => f.driveFileId === inLinked.id,
    ),
  ).toBe(false);

  // The poller sees the same Drive changes and keeps that state.
  await fake.poll();
  expect(
    (await filesOf(SONGS.paperPlanes.id)).find(
      (f) => f.driveFileId === inLinked.id,
    )?.sourceFolderId,
  ).toBe(other.id);
  expect(
    (await filesOf(SONGS.skyline.id)).some(
      (f) => f.driveFileId === inLinked.id,
    ),
  ).toBe(false);

  // A moved linked folder keeps its own link and its files' auto links.
  await ava.post(moveUrl, { data: { ids: [other.id], folderId: plain.id } });
  const moved = (await filesOf(SONGS.paperPlanes.id)).filter(
    (f) => f.available,
  );
  expect(moved.map((f) => f.driveFileId).sort()).toEqual(
    [other.id, inLinked.id].sort(),
  );
});

test("zip: folders zip recursively with deduped names, empty folders, and skipped Google documents", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const music = await fake.external({
    action: "folder",
    name: "Music",
    parentId: root,
  });
  const sub = await fake.external({
    action: "folder",
    name: "Stems",
    parentId: music.id,
  });
  await fake.external({ action: "folder", name: "Empty", parentId: music.id });
  await fake.external({
    action: "add",
    name: "a.txt",
    parentId: music.id,
    content: "AAA",
  });
  await fake.external({
    action: "add",
    name: "a.txt",
    parentId: music.id,
    content: "A2",
  });
  await fake.external({
    action: "add",
    name: "b.txt",
    parentId: sub.id,
    content: "BBB",
  });
  await fake.external({
    action: "add",
    name: "Lyrics",
    parentId: music.id,
    content: "doc",
    mimeType: GDOC,
  });
  const loose = await fake.external({
    action: "add",
    name: "loose.txt",
    parentId: root,
    content: "L",
  });

  const check = await ava.get(zipUrl, {
    params: { ids: music.id, check: "1" },
  });
  expect(check.status()).toBe(200);
  expect(await check.json()).toEqual({
    files: 3,
    bytes: 8,
    skippedDocs: 1,
    zipName: "music.zip",
  });

  const res = await ava.get(zipUrl, { params: { ids: music.id } });
  expect(res.status()).toBe(200);
  expect(res.headers()["content-type"]).toBe("application/zip");
  expect(res.headers()["content-disposition"]).toContain("music.zip");
  const entries = listZip(Buffer.from(await res.body()));
  expect(Object.keys(entries).sort()).toEqual([
    "Music/Empty/",
    "Music/Stems/b.txt",
    "Music/a (2).txt",
    "Music/a.txt",
    "missing.txt",
  ]);
  expect(entries["Music/Stems/b.txt"]).toBe("BBB");
  expect(["AAA", "A2"]).toContain(entries["Music/a.txt"]);
  expect(entries["missing.txt"]).toContain("Music/Lyrics");

  // Several items zip under the generic name; a lone file selection too.
  const two = await ava.get(zipUrl, {
    params: { ids: `${music.id},${loose.id}` },
  });
  expect(two.headers()["content-disposition"]).toMatch(
    /greenroom-files-\d{4}-\d{2}-\d{2}\.zip/,
  );
  // Items that share a folder below the root are named after that folder.
  const inMusic = await ava.get(zipUrl, {
    params: { ids: `${sub.id},${(await fake.byName("Empty"))!.id}` },
  });
  expect(inMusic.headers()["content-disposition"]).toMatch(
    /music-\d{4}-\d{2}-\d{2}\.zip/,
  );
  expect(Object.keys(listZip(Buffer.from(await two.body()))).sort()).toContain(
    "loose.txt",
  );
});

test("zip: validation, caps, membership, and Drive outages", async ({
  testApi,
}) => {
  const { ava, fake, root } = await setup(testApi);
  const empty = await fake.external({
    action: "folder",
    name: "Nothing",
    parentId: root,
  });
  const docOnly = await fake.external({
    action: "add",
    name: "Notes",
    parentId: root,
    content: "n",
    mimeType: GDOC,
  });
  const file = await fake.external({
    action: "add",
    name: "f.txt",
    parentId: root,
    content: "f",
  });
  const outside = await fake.external({ action: "folder", name: "Elsewhere" });

  expect((await ava.get(zipUrl)).status()).toBe(422);
  expect((await ava.get(zipUrl, { params: { ids: "a b!" } })).status()).toBe(
    422,
  );
  // A repeated ids param is a validation error, not a server error.
  expect((await ava.get(`${zipUrl}?ids=a&ids=b`)).status()).toBe(422);
  expect((await ava.get(`${zipUrl}?ids=a&ids=b&check=1`)).status()).toBe(422);
  const many = Array.from({ length: 201 }, (_, i) => `id${i}`).join(",");
  expect((await ava.get(zipUrl, { params: { ids: many } })).status()).toBe(422);
  expect(
    (await ava.get(zipUrl, { params: { ids: outside.id } })).status(),
  ).toBe(404);
  expect(
    (await ava.get(zipUrl, { params: { ids: "nope-not-an-id" } })).status(),
  ).toBe(404);

  // Nothing downloadable: an empty folder, or only Google documents.
  for (const id of [empty.id, docOnly.id]) {
    for (const params of [
      { ids: id } as Record<string, string>,
      { ids: id, check: "1" },
    ]) {
      const res = await ava.get(zipUrl, { params });
      expect(res.status()).toBe(422);
      expect(await codeOf(res)).toBe("FILES_ZIP_EMPTY");
    }
  }

  // Nesting deeper than the cap is refused before anything streams.
  let parent = root;
  for (let i = 0; i < 11; i++) {
    parent = (
      await fake.external({ action: "folder", name: `d${i}`, parentId: parent })
    ).id;
  }
  await fake.external({
    action: "add",
    name: "deep.txt",
    parentId: parent,
    content: "x",
  });
  const top = (await fake.byName("d0"))!;
  const tooDeep = await ava.get(zipUrl, { params: { ids: top.id } });
  expect(tooDeep.status()).toBe(422);
  expect(await codeOf(tooDeep)).toBe("FILES_ZIP_TOO_LARGE");

  const outsider = await clientFor(testApi, "outsider@example.com");
  expect(
    (await outsider.get(zipUrl, { params: { ids: file.id } })).status(),
  ).toBe(404);

  await fake.failGetFile();
  try {
    for (const params of [
      { ids: file.id } as Record<string, string>,
      { ids: file.id, check: "1" },
    ]) {
      const res = await ava.get(zipUrl, { params });
      expect(res.status()).toBe(503);
      expect(await codeOf(res)).toBe("DRIVE_UNAVAILABLE");
    }
  } finally {
    await fake.clearFailures();
  }
  expect((await ava.get(zipUrl, { params: { ids: file.id } })).status()).toBe(
    200,
  );
});
