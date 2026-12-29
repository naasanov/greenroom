import {
  GIG_IDS,
  SONGS,
  USERS,
  driveFileSongLinks,
  gigs,
  mediaItems,
  songs,
} from "@greenroom/db";
import type { APIRequestContext } from "@playwright/test";
import { and, eq, sql } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import {
  BAND,
  DRIVE,
  FakeDrive,
  anon,
  clientFor,
  linkDrive,
  setupDrive,
  type Fx,
} from "./api-media-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const FILES = `/bands/${BAND}/files`;
const folderUrl = (id?: string) => `${FILES}/folder${id ? `/${id}` : ""}`;
const trashUrl = `${FILES}/items/trash`;
const itemUrl = (id: string) => `${FILES}/items/${id}`;
const media = (gig: string) => `/bands/${BAND}/gigs/${gig}/media`;
const codeOf = async (res: { json(): Promise<{ code?: string }> }) =>
  (await res.json()).code;

interface Entry {
  id: string;
  name: string;
  kind: string;
  gig: { id: string; title: string; date: string } | null;
  songLinks: { songId: string; title: string }[];
  isGigsRoot: boolean;
  mimeType: string | null;
  sizeBytes: number | null;
  thumbnailAvailable: boolean;
}

async function listing(api: APIRequestContext, id?: string) {
  const res = await api.get(folderUrl(id));
  expect(res.status()).toBe(200);
  return res.json() as Promise<{
    folder: { id: string; name: string; isRoot: boolean; isGigsRoot: boolean };
    breadcrumbs: { id: string; name: string; isGigsRoot?: boolean }[];
    items: Entry[];
    truncated: boolean;
  }>;
}

async function entry(api: APIRequestContext, name: string, parent?: string) {
  const e = (await listing(api, parent)).items.find((i) => i.name === name);
  expect(e, `entry ${name}`).toBeTruthy();
  return e!;
}

test("root listing, sorting, nested browse, and breadcrumbs", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const ben = await clientFor(testApi, USERS.ben.email);
  const fake = await FakeDrive.create();

  // Unlinked band.
  expect((await ben.get(folderUrl())).status()).toBe(409);

  const status = await setupDrive(ava);
  const root = status.folderId as string;
  await fake.external({ action: "folder", name: "zeta", parentId: root });
  const alpha = await fake.external({
    action: "folder",
    name: "Alpha",
    parentId: root,
  });
  await fake.external({
    action: "add",
    name: "b.txt",
    parentId: root,
    content: "hello world",
    mimeType: "text/plain",
  });

  const top = await listing(ben);
  expect(top.folder).toMatchObject({
    id: root,
    isRoot: true,
    isGigsRoot: false,
  });
  expect(top.breadcrumbs).toEqual([{ id: root, name: "Band stuff" }]);
  expect(top.items.map((i) => i.name)).toEqual([
    "Alpha",
    "Gigs",
    "Profile photos",
    "zeta",
    "b.txt",
  ]);
  expect(top.truncated).toBe(false);
  const gigsEntry = top.items.find((i) => i.name === "Gigs")!;
  expect(gigsEntry.isGigsRoot).toBe(true);
  expect(gigsEntry.id).toBe(status.gigsFolderId);
  const file = top.items.find((i) => i.name === "b.txt")!;
  expect(file).toMatchObject({
    kind: "file",
    mimeType: "text/plain",
    sizeBytes: 11,
    thumbnailAvailable: true,
    gig: null,
    songLinks: [],
  });
  // "root" is an alias for the Files root.
  expect((await listing(ben, "root")).folder.id).toBe(root);

  // Nested browse.
  const inner = await fake.external({
    action: "folder",
    name: "Inner",
    parentId: alpha.id,
  });
  const innerList = await listing(ben, inner.id);
  expect(innerList.folder).toMatchObject({ name: "Inner", isRoot: false });
  expect(innerList.breadcrumbs.map((b) => b.name)).toEqual([
    "Band stuff",
    "Alpha",
    "Inner",
  ]);
  const gigsList = await listing(ben, status.gigsFolderId);
  expect(gigsList.folder.isGigsRoot).toBe(true);
  expect(gigsList.breadcrumbs.at(-1)).toEqual({
    id: status.gigsFolderId,
    name: "Gigs",
    isGigsRoot: true,
  });

  // Content and thumbnail streaming, with ranges.
  const full = await ben.get(`${itemUrl(file.id)}/content`);
  expect(full.status()).toBe(200);
  // text/plain is not inline-safe, so it is always an attachment.
  expect(full.headers()["content-disposition"]).toContain("attachment");
  expect(await full.text()).toBe("hello world");
  const part = await ben.get(`${itemUrl(file.id)}/content`, {
    headers: { Range: "bytes=0-4" },
  });
  expect(part.status()).toBe(206);
  expect(part.headers()["content-range"]).toBe("bytes 0-4/11");
  expect(await part.text()).toBe("hello");
  const past = await ben.get(`${itemUrl(file.id)}/content`, {
    headers: { Range: "bytes=50-" },
  });
  expect(past.status()).toBe(416);
  const pic = await fake.external({
    action: "add",
    name: "pic.png",
    parentId: root,
    content: "png",
    mimeType: "image/png",
  });
  const inline = await ben.get(`${itemUrl(pic.id)}/content`);
  expect(inline.headers()["content-disposition"]).toContain("inline");
  const dl = await ben.get(`${itemUrl(pic.id)}/content?download=1`);
  expect(dl.headers()["content-disposition"]).toContain("attachment");
  // Native Google docs are exported to PDF instead of failing.
  const gdoc = await fake.external({
    action: "add",
    name: "Chart",
    parentId: root,
    content: "lyrics",
    mimeType: "application/vnd.google-apps.document",
  });
  const exported = await ben.get(`${itemUrl(gdoc.id)}/content`, {
    headers: { Range: "bytes=0-4" },
  });
  expect(exported.status()).toBe(200);
  expect(exported.headers()["content-type"]).toBe("application/pdf");
  expect(exported.headers()["content-disposition"]).toContain("Chart.pdf");
  expect(await exported.text()).toContain("%PDF");
  expect((await ben.get(`${itemUrl(file.id)}/thumbnail`)).status()).toBe(200);
  expect((await ben.get(`${itemUrl(alpha.id)}/content`)).status()).toBe(404);
  expect((await ben.get(`${itemUrl(alpha.id)}/thumbnail`)).status()).toBe(404);
  // A file id is not a folder.
  expect((await ben.get(folderUrl(file.id))).status()).toBe(404);
});

test("foreign folder ids are rejected everywhere and non-members get 404", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  const root = status.folderId as string;

  const foreign = await fake.external({ action: "folder", name: "Foreign" });
  const foreignFile = await fake.external({
    action: "add",
    name: "x.txt",
    parentId: foreign.id,
    content: "x",
  });
  const trashedFolder = await fake.external({
    action: "folder",
    name: "Gone",
    parentId: root,
  });
  await fake.external({ action: "trash", fileId: trashedFolder.id });

  for (const id of [foreign.id, foreignFile.id, trashedFolder.id, "nope"]) {
    expect((await ava.get(folderUrl(id))).status(), `list ${id}`).toBe(404);
    expect(
      (
        await ava.post(`${FILES}/folders`, {
          data: { parentId: id, name: "n" },
        })
      ).status(),
    ).toBe(404);
    expect(
      (await ava.patch(itemUrl(id), { data: { name: "n" } })).status(),
    ).toBe(404);
    expect((await ava.post(trashUrl, { data: { ids: [id] } })).status()).toBe(
      404,
    );
    expect((await ava.get(`${itemUrl(id)}/content`)).status()).toBe(404);
    expect((await ava.get(`${itemUrl(id)}/thumbnail`)).status()).toBe(404);
    expect(
      (
        await ava.put(`${itemUrl(id)}/songs`, {
          data: { songIds: [SONGS.skyline.id] },
        })
      ).status(),
    ).toBe(404);
  }
  // Nothing foreign was touched.
  expect((await fake.byName("Foreign"))?.trashed).toBe(false);
  expect((await fake.byName("x.txt"))?.trashed).toBe(false);

  const outsider = await clientFor(testApi, "outsider@example.com");
  expect((await outsider.get(folderUrl())).status()).toBe(404);
  expect(
    (
      await outsider.post(`${FILES}/folders`, {
        data: { parentId: "root", name: "n" },
      })
    ).status(),
  ).toBe(404);
  expect(
    (await outsider.post(trashUrl, { data: { ids: [root] } })).status(),
  ).toBe(404);
  expect(
    (
      await outsider.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
    ).status(),
  ).toBe(404);
  expect(
    (
      await outsider.post(`${media(GIG_IDS.pastBar)}/link-folder`, {
        data: { folderId: root },
      })
    ).status(),
  ).toBe(404);
  expect(
    (
      await outsider.post(`${DRIVE}/gigs-folder`, { data: { create: true } })
    ).status(),
  ).toBe(404);
});

test("members create, rename, and trash; protected folders refuse", async ({
  testApi,
}) => {
  const seed = await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const ben = await clientFor(testApi, USERS.ben.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  const root = status.folderId as string;

  // Plain member can create at the root and nested.
  const made = await ben.post(`${FILES}/folders`, {
    data: { parentId: "root", name: "Charts" },
  });
  expect(made.status()).toBe(201);
  const charts = await made.json();
  expect(charts).toMatchObject({ name: "Charts", kind: "folder" });
  expect((await fake.byName("Charts"))?.parentId).toBe(root);
  const sub = await (
    await ben.post(`${FILES}/folders`, {
      data: { parentId: charts.id, name: "Sub" },
    })
  ).json();
  expect((await fake.byName("Sub"))?.parentId).toBe(charts.id);
  expect(
    (
      await ben.post(`${FILES}/folders`, {
        data: { parentId: "root", name: " " },
      })
    ).status(),
  ).toBe(400);

  // Rename.
  const renamed = await ben.patch(itemUrl(sub.id), { data: { name: "Sub 2" } });
  expect(renamed.status()).toBe(200);
  expect((await fake.byName("Sub 2"))?.id).toBe(sub.id);
  expect(
    (await ben.patch(itemUrl(root), { data: { name: "New" } })).status(),
  ).toBe(409);
  expect(
    await codeOf(await ben.patch(itemUrl(root), { data: { name: "New" } })),
  ).toBe("FILES_ROOT_PROTECTED");
  expect((await fake.byName("Band stuff"))?.id).toBe(root);
  // Renaming the gigs root is allowed.
  expect(
    (
      await ben.patch(itemUrl(status.gigsFolderId), {
        data: { name: "Shows" },
      })
    ).status(),
  ).toBe(200);
  expect(
    (await listing(ben)).items.some((i) => i.name === "Shows" && i.isGigsRoot),
  ).toBe(true);

  // Trash a plain folder (with contents) and a file.
  const f = await fake.external({
    action: "add",
    name: "chart.pdf",
    parentId: charts.id,
    mimeType: "application/pdf",
  });
  const t = await ben.post(trashUrl, { data: { ids: [charts.id, f.id] } });
  expect(t.status()).toBe(200);
  expect(await t.json()).toEqual({ trashed: 2 });
  expect((await fake.byName("Charts"))?.trashed).toBe(true);
  expect((await listing(ben)).items.some((i) => i.name === "Charts")).toBe(
    false,
  );
  expect((await ben.get(folderUrl(charts.id))).status()).toBe(404);

  // Protected: Files root, gigs root, gig folder (an empty Profile photos is covered in api-files-protected).
  for (const id of [root, status.gigsFolderId]) {
    const res = await ben.post(trashUrl, { data: { ids: [id] } });
    expect(res.status()).toBe(409);
    expect(await codeOf(res)).toBe("FILES_GIG_FOLDER_PROTECTED");
  }
  const created = await ben.post(`${media(GIG_IDS.upcomingClub)}/folders`, {
    data: { name: "Stage" },
  });
  expect(created.status()).toBe(201);
  const gig = seed.gigs.upcomingClub;
  const gigName = `${gig.date.slice(2)} ${gig.title}`;
  const gigsList = await listing(ben, status.gigsFolderId);
  const gigEntry = gigsList.items.find((i) => i.name === gigName)!;
  expect(gigEntry.gig).toEqual({
    id: gig.id,
    title: gig.title,
    date: gig.date,
  });
  const plainFile = await fake.external({
    action: "add",
    name: "keep.txt",
    parentId: root,
  });
  const ok = await ben.post(trashUrl, {
    data: { ids: [plainFile.id, gigEntry.id] },
  });
  expect(ok.status()).toBe(409);
  expect(await codeOf(ok)).toBe("FILES_GIG_FOLDER_PROTECTED");
  expect((await fake.byName(gigName))?.trashed).toBe(false);
  // A mixed batch is all or nothing.
  expect((await fake.byName("keep.txt"))?.trashed).toBe(false);
  // Gig folders can be renamed in Drive.
  expect(
    (
      await ben.patch(itemUrl(gigEntry.id), { data: { name: "renamed gig" } })
    ).status(),
  ).toBe(200);
  expect((await listing(ben, status.gigsFolderId)).items[0]!.gig?.id).toBe(
    gig.id,
  );
});

test("song links: set, list, unavailable after trash, cascade on song delete", async ({
  testApi,
  db,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const ben = await clientFor(testApi, USERS.ben.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  const root = status.folderId as string;
  const doc = await fake.external({
    action: "add",
    name: "tab.pdf",
    parentId: root,
    mimeType: "application/pdf",
  });
  const folder = await fake.external({
    action: "folder",
    name: "Stems",
    parentId: root,
  });

  const set = await ben.put(`${itemUrl(doc.id)}/songs`, {
    data: { songIds: [SONGS.skyline.id, SONGS.paperPlanes.id] },
  });
  expect(set.status()).toBe(200);
  expect(
    (await set.json()).songLinks.map((l: { title: string }) => l.title),
  ).toEqual(["Paper Planes", "Skyline Drive"]);
  await ben.put(`${itemUrl(folder.id)}/songs`, {
    data: { songIds: [SONGS.skyline.id] },
  });
  expect((await entry(ben, "tab.pdf")).songLinks).toHaveLength(2);

  const files = await (
    await ben.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
  ).json();
  expect(files).toHaveLength(2);
  expect(
    files.find((f: { driveFileId: string }) => f.driveFileId === doc.id),
  ).toMatchObject({
    name: "tab.pdf",
    mimeType: "application/pdf",
    isFolder: false,
    available: true,
    parentId: root,
    gig: null,
  });
  expect(
    files.find((f: { driveFileId: string }) => f.driveFileId === folder.id),
  ).toMatchObject({
    isFolder: true,
    available: true,
  });

  // Replacing the set is complete, not additive; unknown and foreign songs are refused.
  await ben.put(`${itemUrl(doc.id)}/songs`, {
    data: { songIds: [SONGS.paperPlanes.id] },
  });
  expect((await entry(ben, "tab.pdf")).songLinks.map((l) => l.title)).toEqual([
    "Paper Planes",
  ]);
  expect(
    (
      await ben.put(`${itemUrl(doc.id)}/songs`, {
        data: { songIds: [SONGS.sideProjectSong.id] },
      })
    ).status(),
  ).toBe(422);
  expect(
    (
      await ben.put(`${itemUrl(doc.id)}/songs`, { data: { songIds: ["x"] } })
    ).status(),
  ).toBe(400);
  await ben.put(`${itemUrl(doc.id)}/songs`, {
    data: { songIds: [SONGS.skyline.id, SONGS.paperPlanes.id] },
  });

  // Rename in Drive is reflected; trash, delete, and moving out mark it unavailable.
  await fake.external({ action: "rename", fileId: doc.id, name: "tab v2.pdf" });
  const renamed = await (
    await ben.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
  ).json();
  expect(
    renamed.find((f: { driveFileId: string }) => f.driveFileId === doc.id).name,
  ).toBe("tab v2.pdf");
  // The poller stores the new name before the file goes away.
  await fake.poll();

  await ben.post(trashUrl, { data: { ids: [doc.id] } });
  const afterTrash = await (
    await ben.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
  ).json();
  expect(
    afterTrash.find((f: { driveFileId: string }) => f.driveFileId === doc.id),
  ).toMatchObject({ available: false, name: "tab v2.pdf" });
  await fake.external({ action: "delete", fileId: folder.id });
  const afterDelete = await (
    await ben.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
  ).json();
  expect(afterDelete.map((f: { available: boolean }) => f.available)).toEqual([
    false,
    false,
  ]);
  const moved = await fake.external({
    action: "add",
    name: "m.txt",
    parentId: status.folderId,
  });
  await ben.put(`${itemUrl(moved.id)}/songs`, {
    data: { songIds: [SONGS.skyline.id] },
  });
  const foreign = await fake.external({ action: "folder", name: "Elsewhere" });
  await fake.external({
    action: "move",
    fileId: moved.id,
    parentId: foreign.id,
  });
  const out = await (
    await ben.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
  ).json();
  expect(
    out.find((f: { driveFileId: string }) => f.driveFileId === moved.id)
      .available,
  ).toBe(false);
  // Links are never deleted by availability checks.
  const rows = await db
    .select()
    .from(driveFileSongLinks)
    .where(eq(driveFileSongLinks.songId, SONGS.skyline.id));
  expect(rows).toHaveLength(3);

  // Unlink works for unavailable files; 404 for repeats, unknown and foreign songs.
  const unlinkUrl = (song: string, id: string) =>
    `/bands/${BAND}/songs/${song}/files/${id}`;
  expect((await ben.delete(unlinkUrl(SONGS.skyline.id, doc.id))).status()).toBe(
    204,
  );
  expect((await ben.delete(unlinkUrl(SONGS.skyline.id, doc.id))).status()).toBe(
    404,
  );
  expect(
    (await ben.delete(unlinkUrl(SONGS.sideProjectSong.id, doc.id))).status(),
  ).toBe(404);
  const left = await (
    await ben.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
  ).json();
  expect(left.map((f: { driveFileId: string }) => f.driveFileId)).not.toContain(
    doc.id,
  );
  expect(left).toHaveLength(2);

  expect(
    (
      await ben.get(`/bands/${BAND}/songs/${SONGS.sideProjectSong.id}/files`)
    ).status(),
  ).toBe(404);

  // Deleting the song cascades its links.
  await db.delete(songs).where(eq(songs.id, SONGS.skyline.id));
  expect(
    await db
      .select()
      .from(driveFileSongLinks)
      .where(eq(driveFileSongLinks.songId, SONGS.skyline.id)),
  ).toHaveLength(0);
});

test("gigs root change validates and leaves existing gig folders alone", async ({
  testApi,
  db,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const ben = await clientFor(testApi, USERS.ben.email);
  const fake = await FakeDrive.create();

  expect(
    (
      await ben.post(`${DRIVE}/gigs-folder`, { data: { create: true } })
    ).status(),
  ).toBe(409);

  const status = await setupDrive(ava);
  const root = status.folderId as string;
  const oldGigs = status.gigsFolderId as string;
  await ben.post(`${media(GIG_IDS.upcomingClub)}/folders`, {
    data: { name: "S" },
  });
  const [gigBefore] = await db
    .select({ f: gigs.driveFolderId })
    .from(gigs)
    .where(eq(gigs.id, GIG_IDS.upcomingClub));

  const post = (data: unknown) => ben.post(`${DRIVE}/gigs-folder`, { data });
  const reject = async (data: unknown, status_: number, code?: string) => {
    const res = await post(data);
    expect(res.status()).toBe(status_);
    if (code) expect(await codeOf(res)).toBe(code);
  };
  await reject({}, 400);
  await reject({ folderId: root }, 422, "FILES_OUTSIDE_ROOT");
  const foreign = await fake.external({ action: "folder", name: "Foreign" });
  await reject({ folderId: foreign.id }, 422, "FILES_OUTSIDE_ROOT");
  await reject({ folderId: "nope" }, 422, "FILES_OUTSIDE_ROOT");
  const aFile = await fake.external({
    action: "add",
    name: "f.txt",
    parentId: root,
  });
  await reject({ folderId: aFile.id }, 422, "DRIVE_NOT_A_FOLDER");
  const trashed = await fake.external({
    action: "folder",
    name: "T",
    parentId: root,
  });
  await fake.external({ action: "trash", fileId: trashed.id });
  await reject({ folderId: trashed.id }, 422, "FILES_OUTSIDE_ROOT");
  expect(
    (await ben.get(`${DRIVE}/status`).then((r) => r.json())).gigsFolderId,
  ).toBe(oldGigs);

  // Pick an existing nested folder.
  const nested = await fake.external({
    action: "folder",
    name: "Shows",
    parentId: root,
  });
  const picked = await post({ folderId: nested.id });
  expect(picked.status()).toBe(200);
  expect((await picked.json()).gigsFolderId).toBe(nested.id);
  const [gigAfter] = await db
    .select({ f: gigs.driveFolderId })
    .from(gigs)
    .where(eq(gigs.id, GIG_IDS.upcomingClub));
  expect(gigAfter!.f).toBe(gigBefore!.f);
  expect(
    (await fake.files()).find((f) => f.id === gigBefore!.f)?.parentId,
  ).toBe(oldGigs);

  // New gig folders land under the new gigs root.
  await ben.post(`${media(GIG_IDS.pastBar)}/folders`, { data: { name: "S" } });
  const [pastBar] = await db
    .select({ f: gigs.driveFolderId })
    .from(gigs)
    .where(eq(gigs.id, GIG_IDS.pastBar));
  expect((await fake.files()).find((f) => f.id === pastBar!.f)?.parentId).toBe(
    nested.id,
  );

  // Create a fresh folder, default and custom name.
  const created = await (await post({ create: true })).json();
  const createdFolder = (await fake.files()).find(
    (f) => f.id === created.gigsFolderId,
  )!;
  expect(createdFolder).toMatchObject({ name: "Gigs", parentId: root });
  const custom = await (
    await post({ create: true, name: "Shows 2027" })
  ).json();
  expect(
    (await fake.files()).find((f) => f.id === custom.gigsFolderId)?.name,
  ).toBe("Shows 2027");
});

test("setRootFolder accepts a gigsFolderId in one call", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  await linkDrive(ava);
  const picker = await (await ava.get(`${DRIVE}/fake-picker`)).json();
  const stuff = picker.folders.find(
    (f: { name: string }) => f.name === "Band stuff",
  );
  const other = picker.folders.find(
    (f: { name: string }) => f.name === "Greenroom demo",
  );
  const shows = await fake.external({
    action: "folder",
    name: "Shows",
    parentId: stuff.id,
  });
  const outside = await fake.external({
    action: "folder",
    name: "Out",
    parentId: other.id,
  });

  for (const bad of [stuff.id, outside.id, "nope"]) {
    const res = await ava.post(`${DRIVE}/folder`, {
      data: { folderId: stuff.id, gigsFolderId: bad },
    });
    expect(res.status(), bad).toBe(422);
  }
  expect(
    (await ava.get(`${DRIVE}/status`).then((r) => r.json())).folderSet,
  ).toBe(false);

  const res = await ava.post(`${DRIVE}/folder`, {
    data: { folderId: stuff.id, gigsFolderId: shows.id },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({ folderSet: true, gigsFolderId: shows.id });
  const files = await fake.files();
  expect(files.filter((f: Fx) => f.name === "Gigs")).toHaveLength(0);
  expect(files.find((f: Fx) => f.name === "Profile photos")?.parentId).toBe(
    stuff.id,
  );
});

test("link an existing folder to a gig: backfill, idempotence, and 409s", async ({
  testApi,
  db,
}) => {
  const seed = await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const ben = await clientFor(testApi, USERS.ben.email);
  const fake = await FakeDrive.create();
  const link = (gig: string, folderId: string, api = ben) =>
    api.post(`${media(gig)}/link-folder`, { data: { folderId } });

  const GIG = GIG_IDS.upcomingClub;
  expect((await link(GIG, "x")).status()).toBe(409);

  const status = await setupDrive(ava);
  const root = status.folderId as string;
  const old = await fake.external({
    action: "folder",
    name: "Old show",
    parentId: root,
  });
  await fake.external({
    action: "add",
    name: "a.jpg",
    parentId: old.id,
    mimeType: "image/jpeg",
    content: "aaa",
  });
  await fake.external({
    action: "add",
    name: "b.txt",
    parentId: old.id,
    mimeType: "text/plain",
  });
  const crowd = await fake.external({
    action: "folder",
    name: "Crowd",
    parentId: old.id,
  });
  await fake.external({
    action: "add",
    name: "c.jpg",
    parentId: crowd.id,
    mimeType: "image/jpeg",
  });
  await fake.external({ action: "folder", name: "Deeper", parentId: crowd.id });

  // Rejections leave everything unchanged.
  const foreign = await fake.external({ action: "folder", name: "Foreign" });
  const aFile = await fake.external({
    action: "add",
    name: "f.txt",
    parentId: root,
  });
  for (const [id, code] of [
    [foreign.id, "FILES_OUTSIDE_ROOT"],
    ["nope", "FILES_OUTSIDE_ROOT"],
    [root, "FILES_OUTSIDE_ROOT"],
    [status.gigsFolderId, "FILES_OUTSIDE_ROOT"],
    [aFile.id, "DRIVE_NOT_A_FOLDER"],
  ] as const) {
    const res = await link(GIG, id);
    expect(res.status(), id).toBe(422);
    expect(await codeOf(res)).toBe(code);
  }
  expect(
    (
      await link(GIG, old.id, await clientFor(testApi, "outsider@example.com"))
    ).status(),
  ).toBe(404);
  expect(
    (
      await ben.post(
        `${media("00000000-0000-4000-8000-000000000000")}/link-folder`,
        {
          data: { folderId: old.id },
        },
      )
    ).status(),
  ).toBe(404);
  expect(
    (await ben.post(`${media(GIG)}/link-folder`, { data: {} })).status(),
  ).toBe(400);

  // A plain member links it; backfill mirrors what the poller creates.
  const res = await link(GIG, old.id);
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body.driveLinked).toBe(true);
  expect(body.driveFolderUrl).toContain(old.id);
  expect(body.unsorted.map((i: { name: string }) => i.name).sort()).toEqual([
    "a.jpg",
    "b.txt",
  ]);
  expect(body.folders).toHaveLength(1);
  expect(body.folders[0]).toMatchObject({ name: "Crowd", position: 0 });
  expect(body.folders[0].items.map((i: { name: string }) => i.name)).toEqual([
    "c.jpg",
  ]);
  expect(body.counts).toEqual({ photos: 2, videos: 0, other: 1 });
  const [gigRow] = await db.select().from(gigs).where(eq(gigs.id, GIG));
  expect(gigRow!.driveFolderId).toBe(old.id);
  const items = await db
    .select()
    .from(mediaItems)
    .where(eq(mediaItems.gigId, GIG));
  expect(items).toHaveLength(3);
  expect(items.every((i) => i.uploadedByUserId === null && !i.missing)).toBe(
    true,
  );
  expect(items.find((i) => i.name === "a.jpg")).toMatchObject({
    mimeType: "image/jpeg",
    sizeBytes: 3,
    folderId: null,
  });
  expect(items.find((i) => i.name === "c.jpg")!.folderId).not.toBeNull();
  // Images are served through the media routes.
  const a = body.unsorted.find((i: { name: string }) => i.name === "a.jpg");
  expect((await ben.get(`/bands/${BAND}/media/${a.id}/content`)).status()).toBe(
    200,
  );

  // Files listing now badges the folder with the gig.
  const badge = await entry(ben, "Old show");
  expect(badge.gig).toEqual({
    id: GIG,
    title: seed.gigs.upcomingClub.title,
    date: seed.gigs.upcomingClub.date,
  });
  expect(badge.kind).toBe("folder");

  // The poller sees later Drive additions as the gig's media and leaves the backfill alone.
  await fake.external({
    action: "add",
    name: "late.jpg",
    parentId: old.id,
    mimeType: "image/jpeg",
  });
  await fake.poll();
  const afterPoll = await (await ben.get(media(GIG))).json();
  expect(
    afterPoll.unsorted.map((i: { name: string }) => i.name).sort(),
  ).toEqual(["a.jpg", "b.txt", "late.jpg"]);
  expect(
    await db
      .select()
      .from(mediaItems)
      .where(and(eq(mediaItems.gigId, GIG), eq(mediaItems.name, "a.jpg"))),
  ).toHaveLength(1);

  // 409s: the gig already has a folder; the folder belongs to another gig.
  const again = await link(GIG, old.id);
  expect(again.status()).toBe(409);
  expect(await codeOf(again)).toBe("GIG_ALREADY_HAS_FOLDER");
  const other = await link(GIG_IDS.pastBar, old.id);
  expect(other.status()).toBe(409);
  expect(await codeOf(other)).toBe("FILES_FOLDER_ALREADY_LINKED");
  const [pb] = await db.select().from(gigs).where(eq(gigs.id, GIG_IDS.pastBar));
  expect(pb!.driveFolderId).toBeNull();

  // A gig folder nested inside a plain folder blocks trashing that plain folder.
  const plain = await fake.external({
    action: "folder",
    name: "Plain",
    parentId: root,
  });
  const inner = await fake.external({
    action: "folder",
    name: "Inner show",
    parentId: plain.id,
  });
  expect((await link(GIG_IDS.pastBar, inner.id)).status()).toBe(200);
  const t = await ben.post(trashUrl, { data: { ids: [plain.id] } });
  expect(t.status()).toBe(409);
  expect(await codeOf(t)).toBe("FILES_GIG_FOLDER_PROTECTED");
  expect((await fake.byName("Plain"))?.trashed).toBe(false);
  // The gig folder is then found at its new place.
  expect((await entry(ben, "Inner show", plain.id)).gig?.id).toBe(
    GIG_IDS.pastBar,
  );
});

test("ancestry cache: warm listings skip Drive lookups and our mutations invalidate at once", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  const root = status.folderId as string;
  const a = await fake.external({
    action: "folder",
    name: "A",
    parentId: root,
  });
  const b = await fake.external({
    action: "folder",
    name: "B",
    parentId: a.id,
  });
  const c = await fake.external({
    action: "folder",
    name: "C",
    parentId: b.id,
  });
  await fake.external({ action: "add", name: "f.txt", parentId: c.id });

  // Cold: the walk fetches every ancestor. Warm: no getFile at all.
  await fake.calls(true);
  const cold = await listing(ava, c.id);
  expect(cold.breadcrumbs.map((x) => x.name)).toEqual([
    "Band stuff",
    "A",
    "B",
    "C",
  ]);
  expect((await fake.calls(true)).filter((n) => n === "getFile")).toHaveLength(
    4,
  );
  await listing(ava, c.id);
  expect((await fake.calls(true)).filter((n) => n === "getFile")).toHaveLength(
    0,
  );
  // Child folders seen in a listing are already verified.
  await listing(ava);
  await fake.calls(true);
  await listing(ava, a.id);
  expect((await fake.calls(true)).filter((n) => n === "getFile")).toHaveLength(
    0,
  );

  // Rename an ancestor: deep breadcrumbs show the new name immediately.
  expect(
    (await ava.patch(itemUrl(b.id), { data: { name: "B renamed" } })).status(),
  ).toBe(200);
  expect((await listing(ava, c.id)).breadcrumbs.map((x) => x.name)).toEqual([
    "Band stuff",
    "A",
    "B renamed",
    "C",
  ]);

  // Trash an ancestor: the cached descendants stop authorizing at once.
  expect((await ava.post(trashUrl, { data: { ids: [b.id] } })).status()).toBe(
    200,
  );
  expect((await ava.get(folderUrl(b.id))).status()).toBe(404);
  expect((await ava.get(folderUrl(c.id))).status()).toBe(404);
  expect((await listing(ava, a.id)).items).toEqual([]);

  // A folder created through the API is listable and its children authorize.
  const made = await (
    await ava.post(`${FILES}/folders`, { data: { parentId: a.id, name: "N" } })
  ).json();
  expect((await listing(ava, a.id)).items.map((i) => i.name)).toEqual(["N"]);
  expect((await listing(ava, made.id)).breadcrumbs.at(-1)?.name).toBe("N");
});

interface SongFileRow {
  name: string;
  driveFileId: string;
  available: boolean;
  parentId: string | null;
  mimeType: string | null;
}

const songFilesUrl = (song: string) => `/bands/${BAND}/songs/${song}/files`;

test("song files read marks availability from live Drive state, with and without folder listings", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const root = (await setupDrive(ava)).folderId as string;
  const skyline = SONGS.skyline.id;
  const add = (name: string, parentId: string) =>
    fake.external({
      action: "add",
      name,
      parentId,
      mimeType: "application/pdf",
    });
  const folderOf = (name: string, parentId?: string) =>
    fake.external({ action: "folder", name, parentId: parentId ?? root });
  const link = (id: string) =>
    ava.put(itemUrl(id) + "/songs", { data: { songIds: [skyline] } });

  const charts = await folderOf("Charts");
  const other = await folderOf("Other");
  const dead = await folderOf("Dead");
  const ren = await add("ren.pdf", charts.id);
  const trashed = await add("trash.pdf", charts.id);
  const out = await add("out.pdf", charts.id);
  const moved = await add("moved.pdf", charts.id);
  const gone = await add("gone.pdf", charts.id);
  await add("keep.pdf", charts.id);
  await add("dead1.pdf", dead.id);
  const manual = await add("manual.pdf", other.id);
  const manualGone = await add("manual-gone.pdf", other.id);
  for (const f of [charts, dead, manual, manualGone]) await link(f.id);

  const elsewhere = await fake.external({
    action: "folder",
    name: "Elsewhere",
  });
  await fake.external({ action: "rename", fileId: ren.id, name: "ren v2.pdf" });
  await fake.external({ action: "trash", fileId: trashed.id });
  await fake.external({
    action: "move",
    fileId: out.id,
    parentId: elsewhere.id,
  });
  await fake.external({ action: "move", fileId: moved.id, parentId: other.id });
  await fake.external({ action: "delete", fileId: gone.id });
  await fake.external({ action: "delete", fileId: manualGone.id });
  await fake.external({ action: "trash", fileId: dead.id });

  const res = await ava.get(songFilesUrl(skyline));
  expect(res.status()).toBe(200);
  const rows = (await res.json()) as SongFileRow[];
  const byName = (n: string) => rows.find((r) => r.name === n);
  const view = (n: string) => {
    const r = byName(n);
    return r && { available: r.available, parentId: r.parentId };
  };
  expect(rows).toHaveLength(11);
  expect(Object.keys(rows[0]!).sort()).toEqual(
    [
      "available",
      "driveFileId",
      "gig",
      "id",
      "isFolder",
      "mimeType",
      "modifiedTime",
      "name",
      "parentId",
      "sizeBytes",
      "sourceFolderId",
      "thumbnailAvailable",
    ].sort(),
  );
  // Renamed in Drive: the live name is returned.
  expect(view("ren v2.pdf")).toEqual({ available: true, parentId: charts.id });
  expect(view("keep.pdf")).toEqual({ available: true, parentId: charts.id });
  // Trashed, deleted, moved out of the root, or under a trashed folder: unavailable, stored name kept.
  expect(view("trash.pdf")).toEqual({ available: false, parentId: null });
  expect(view("gone.pdf")).toEqual({ available: false, parentId: null });
  expect(view("out.pdf")).toEqual({ available: false, parentId: null });
  expect(view("manual-gone.pdf")).toEqual({ available: false, parentId: null });
  expect(view("dead1.pdf")).toEqual({ available: false, parentId: null });
  expect(view("Dead")).toEqual({ available: false, parentId: null });
  // Moved to another folder inside the root: still available under its new parent.
  expect(view("moved.pdf")).toEqual({ available: true, parentId: other.id });
  expect(view("manual.pdf")).toEqual({ available: true, parentId: other.id });
  expect(byName("Charts")).toMatchObject({ isFolder: true, mimeType: null });
  expect(byName("keep.pdf")).toMatchObject({ mimeType: "application/pdf" });
});

test("song files read issues no UPDATEs and a constant number of queries and Drive calls", async ({
  testApi,
  db,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const sqlLog = await anon();
  const root = (await setupDrive(ava)).folderId as string;
  const skyline = SONGS.skyline.id;
  const charts = await fake.external({
    action: "folder",
    name: "Charts",
    parentId: root,
  });
  const add = (i: number) =>
    fake.external({
      action: "add",
      name: `chart ${i}.pdf`,
      parentId: charts.id,
      mimeType: "application/pdf",
    });
  const files: Awaited<ReturnType<typeof add>>[] = [];
  for (let i = 0; i < 3; i++) files.push(await add(i));
  await ava.put(`${itemUrl(charts.id)}/songs`, {
    data: { songIds: [skyline] },
  });

  // Each measured read starts from a cold ancestry cache (an external edit clears it).
  const measure = async (renameTo: string) => {
    await fake.external({
      action: "rename",
      fileId: files[0]!.id,
      name: renameTo,
    });
    // The minutely poller cron shares the API's DB; retry any read that overlapped a pass.
    for (let attempt = 0; ; attempt++) {
      await fake.calls(true);
      await sqlLog.get("/__test__/db/queries", { params: { clear: "1" } });
      const res = await ava.get(songFilesUrl(skyline));
      expect(res.status()).toBe(200);
      const statements = (await (
        await sqlLog.get("/__test__/db/queries")
      ).json()) as string[];
      if (
        statements.some((q) => /drive_sync_cursors|advisory/i.test(q)) &&
        attempt < 5
      )
        continue;
      return {
        links: ((await res.json()) as unknown[]).length,
        queries: statements.length,
        updates: statements.filter((q) =>
          /^\s*update\s+"drive_file_song_links"/i.test(q),
        ).length,
        driveCalls: (await fake.calls()).length,
      };
    }
  };
  const versions = async () =>
    (
      await db.execute(
        sql`select id, name, xmin::text as xmin from drive_file_song_links order by id`,
      )
    ).map((r) => `${r.id}:${r.name}:${r.xmin}`);

  const small = await measure("chart 0 v2.pdf");
  for (let i = 3; i < 50; i++) files.push(await add(i));
  await fake.poll();
  const before = await versions();
  expect(before).toHaveLength(51);
  const large = await measure("chart 0 v3.pdf");

  expect(small.links).toBe(4);
  expect(large.links).toBe(51);
  expect(small.updates).toBe(0);
  expect(large.updates).toBe(0);
  expect(large.queries).toBe(small.queries);
  expect(large.driveCalls).toBe(small.driveCalls);
  // The read leaves every link row untouched, even though Drive renamed a file.
  expect(await versions()).toEqual(before);
  const res = await (await ava.get(songFilesUrl(skyline))).json();
  expect(res.map((r: SongFileRow) => r.name)).toContain("chart 0 v3.pdf");
});

test("the poller converges link names and mime types, trashed files included", async ({
  testApi,
  db,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const root = (await setupDrive(ava)).folderId as string;
  const skyline = SONGS.skyline.id;
  const folder = await fake.external({
    action: "folder",
    name: "Stems",
    parentId: root,
  });
  const file = await fake.external({
    action: "add",
    name: "mix.pdf",
    parentId: root,
    mimeType: "application/pdf",
  });
  const trashed = await fake.external({
    action: "add",
    name: "old.pdf",
    parentId: root,
    mimeType: "application/pdf",
  });
  for (const f of [file, folder, trashed])
    await ava.put(`${itemUrl(f.id)}/songs`, { data: { songIds: [skyline] } });
  await fake.poll();
  const row = async (id: string) =>
    (
      await db
        .select()
        .from(driveFileSongLinks)
        .where(
          and(
            eq(driveFileSongLinks.songId, skyline),
            eq(driveFileSongLinks.driveFileId, id),
          ),
        )
    )[0]!;

  // Stale snapshots (name and mime) catch up on the next Drive change for the file.
  await db
    .update(driveFileSongLinks)
    .set({ mimeType: "text/plain" })
    .where(eq(driveFileSongLinks.driveFileId, file.id));
  await fake.external({
    action: "rename",
    fileId: file.id,
    name: "mix v2.pdf",
  });
  await fake.external({
    action: "rename",
    fileId: folder.id,
    name: "Stems v2",
  });
  await fake.external({
    action: "rename",
    fileId: trashed.id,
    name: "old v2.pdf",
  });
  await fake.external({ action: "trash", fileId: trashed.id });
  await fake.poll();
  expect(await row(file.id)).toMatchObject({
    name: "mix v2.pdf",
    mimeType: "application/pdf",
  });
  expect(await row(folder.id)).toMatchObject({
    name: "Stems v2",
    mimeType: null,
  });
  // A file renamed then trashed in one poll window keeps the name it had when trashed.
  expect(await row(trashed.id)).toMatchObject({ name: "old v2.pdf" });
  const listed = (await (
    await ava.get(songFilesUrl(skyline))
  ).json()) as SongFileRow[];
  expect(listed.find((r) => r.driveFileId === trashed.id)).toMatchObject({
    name: "old v2.pdf",
    available: false,
  });
});

test("a Drive outage is a retryable 503, never not-found, and nothing is changed", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  const root = status.folderId as string;
  const charts = await fake.external({
    action: "folder",
    name: "Charts",
    parentId: root,
  });
  const gone = await fake.external({
    action: "folder",
    name: "Gone",
    parentId: root,
  });
  await fake.external({ action: "trash", fileId: gone.id });
  const outside = await fake.external({ action: "folder", name: "Elsewhere" });

  await fake.failGetFile();
  try {
    for (const res of [
      await ava.get(folderUrl()),
      await ava.get(folderUrl(charts.id)),
      await ava.post(trashUrl, { data: { ids: [charts.id] } }),
      await ava.post(`${FILES}/folders`, {
        data: { parentId: charts.id, name: "Nested" },
      }),
    ]) {
      expect(res.status()).toBe(503);
      expect(await codeOf(res)).toBe("DRIVE_UNAVAILABLE");
    }
    // Nothing was trashed or created behind the failed lookups.
    const during = await fake.files();
    expect(during.find((f) => f.id === charts.id)?.trashed).toBe(false);
    expect(during.find((f) => f.name === "Nested")).toBeUndefined();
  } finally {
    await fake.clearFailures();
  }

  // After the outage the same requests succeed, and missing folders still read as 404.
  expect((await ava.get(folderUrl(charts.id))).status()).toBe(200);
  expect((await ava.get(folderUrl(gone.id))).status()).toBe(404);
  expect((await ava.get(folderUrl(outside.id))).status()).toBe(404);
  expect((await ava.get(folderUrl("nope-not-an-id"))).status()).toBe(404);
});

test("a limited number of Drive failures recovers on retry", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const fake = await FakeDrive.create();
  const status = await setupDrive(ava);
  const root = status.folderId as string;
  await fake.failGetFile(root, 1);
  const first = await ava.get(folderUrl());
  expect(first.status()).toBe(503);
  expect((await ava.get(folderUrl())).status()).toBe(200);
});
