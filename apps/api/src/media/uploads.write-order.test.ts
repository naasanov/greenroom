import assert from "node:assert/strict";
import { test } from "node:test";
import type { Database } from "@greenroom/db";
import {
  DriveAncestryCache,
  FakeGoogleDriveAdapter,
} from "../integrations/index.js";
import type { GoogleLinksService } from "../google-connect/index.js";
import type { JobsService } from "../jobs/index.js";
import { DriveStructureService } from "./drive-structure.service.js";
import { HeicConversionService } from "./heic-conversion.service.js";
import type { HeicConverterService } from "./heic-converter.service.js";
import { MediaService } from "./media.service.js";
import { UploadsService } from "./uploads.service.js";

const TOKEN = "t";
const BAND = "00000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-000000000002";
const OWNER = { userId: USER };

type Write = { op: string; values?: Record<string, unknown> };

/** Each select, update or insert resolves to the next queued rows; writes are recorded. */
function stubDb() {
  const rows: unknown[][] = [];
  const writes: Write[] = [];
  const query = (write?: Write) => {
    const q: object = new Proxy(
      {},
      {
        get: (_, prop) => {
          if (prop === "then")
            return (done: (v: unknown) => void) => done(rows.shift() ?? []);
          return (values: Record<string, unknown>) => {
            if (write && (prop === "set" || prop === "values"))
              write.values = values;
            return q;
          };
        },
      },
    );
    return q;
  };
  const writer = (op: string) => () => {
    const entry = { op };
    writes.push(entry);
    return query(entry);
  };
  const db = {
    select: () => query(),
    update: writer("update"),
    insert: writer("insert"),
  } as unknown as Database;
  return { db, rows, writes };
}

function setup() {
  const drive = new FakeGoogleDriveAdapter();
  const root = drive.seedFolder("Band", "root");
  const { db, rows, writes } = stubDb();
  const links = {
    getAccessToken: async () => TOKEN,
  } as unknown as GoogleLinksService;
  const structure = new DriveStructureService(
    db,
    drive,
    links,
    new DriveAncestryCache(),
  );
  const heic = new HeicConversionService(
    drive,
    null as unknown as HeicConverterService,
  );
  const media = new MediaService(db, structure);
  const uploads = new UploadsService(
    db,
    structure,
    media,
    null as unknown as JobsService,
    heic,
  );
  const band = {
    driveRootFolderId: root.id,
    driveGigsFolderId: "gigs",
    drivePhotosFolderId: "photos",
  };
  return { drive, root, db, rows, writes, media, uploads, band };
}

/** Makes the next call to `obj[key]` fail once (a sync throw for query builders), then restores it. */
function failOnce<T extends object>(
  obj: T,
  key: keyof T,
  message: string,
  sync = false,
) {
  const real = obj[key] as (...a: unknown[]) => unknown;
  (obj as Record<keyof T, unknown>)[key] = () => {
    (obj as Record<keyof T, unknown>)[key] = real;
    if (sync) throw new Error(message);
    return Promise.reject(new Error(message));
  };
}

const nameOf = async (drive: FakeGoogleDriveAdapter, id: string) => {
  const res = await drive.getFile(TOKEN, id);
  return res.status === "ok" ? res.file.name : res.status;
};

const base = {
  gigId: null,
  bandId: BAND,
  uploadedByUserId: USER,
  nameCustomized: false,
  createdAt: new Date(0),
  updatedAt: new Date(0),
  id: "s1",
  mimeType: "application/pdf",
  totalBytes: 1,
};

// ---- applyFilesPatch ----

function completeRow(driveFileId: string) {
  return { ...base, status: "complete", fileName: "old.pdf", driveFileId };
}

/** Queues the reads of one patch call: the session, the band, the update result. */
function queuePatch(
  rows: unknown[][],
  row: object,
  band: object,
  fileName = "new.pdf",
) {
  rows.push([row], [band], [{ ...row, fileName }]);
}

test("rename: row write fails, so Drive is untouched and a retry renames both", async () => {
  const { drive, root, db, rows, writes, uploads, band } = setup();
  const file = drive.seedFile("old.pdf", root.id, "x", "application/pdf");
  const row = completeRow(file.id);
  failOnce(db, "update", "db down", true);
  rows.push([row], [band]);
  await assert.rejects(
    uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" }),
    /db down/,
  );
  assert.ok(!drive.callLog.includes("rename"));
  assert.equal(await nameOf(drive, file.id), "old.pdf");

  writes.length = 0;
  queuePatch(rows, row, band);
  const out = await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  assert.equal(out.fileName, "new.pdf");
  assert.equal(await nameOf(drive, file.id), "new.pdf");
});

test("rename: Drive fails after the row write, so the row is restored and a retry renames both", async () => {
  const { drive, root, rows, writes, uploads, band } = setup();
  const file = drive.seedFile("old.pdf", root.id, "x", "application/pdf");
  const row = completeRow(file.id);
  failOnce(drive, "rename", "drive down");
  queuePatch(rows, row, band);
  await assert.rejects(
    uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" }),
    /drive down/,
  );
  assert.deepEqual(
    writes.map((w) => [w.values?.fileName, w.values?.nameCustomized]),
    [
      ["new.pdf", true],
      ["old.pdf", false],
    ],
  );
  assert.equal(await nameOf(drive, file.id), "old.pdf");

  queuePatch(rows, row, band);
  await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  assert.equal(await nameOf(drive, file.id), "new.pdf");
});

test("rename: Drive and the restore both fail, and a retry of the same patch converges", async () => {
  const { drive, root, db, rows, uploads, band } = setup();
  const file = drive.seedFile("old.pdf", root.id, "x", "application/pdf");
  const row = completeRow(file.id);
  failOnce(drive, "rename", "drive down");
  const realUpdate = db.update.bind(db);
  let updates = 0;
  (db as unknown as { update: unknown }).update = (...a: unknown[]) => {
    if (++updates === 2) throw new Error("db down");
    return (realUpdate as (...x: unknown[]) => unknown)(...a);
  };
  queuePatch(rows, row, band);
  await assert.rejects(
    uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" }),
    /drive down/,
  );
  assert.equal(await nameOf(drive, file.id), "old.pdf");

  queuePatch(rows, { ...row, fileName: "new.pdf" }, band);
  await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  assert.equal(await nameOf(drive, file.id), "new.pdf");
});

test("rename: an unfinished upload only writes the row", async () => {
  const { drive, rows, writes, uploads } = setup();
  const row = { ...completeRow("none"), status: "uploading" };
  rows.push([row], [{ ...row, fileName: "new.pdf" }]);
  await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  assert.equal(writes.length, 1);
  assert.equal(drive.callLog.length, 0);
});

// ---- finalizeFile ----

/** A Files session whose Drive upload finished in the band root, bound for the Target folder. */
async function pendingFilesUpload() {
  const ctx = setup();
  const { drive, root } = ctx;
  const target = drive.seedFolder("Target", root.id);
  const { sessionUri } = await drive.startResumableUpload(TOKEN, {
    name: "a.pdf",
    mimeType: "application/pdf",
    parentId: root.id,
    totalSize: 1,
  });
  const session = {
    ...base,
    status: "uploading",
    fileName: "b.pdf",
    bytesReceived: 0,
    targetDriveFolderId: target.id,
    driveSessionUrl: sessionUri,
  };
  /** Sends the last chunk; the queued reads are the session, the band, then the session again. */
  const send = () => {
    ctx.rows.push([session], [ctx.band], [session]);
    return ctx.uploads.chunk(
      BAND,
      session.id,
      OWNER,
      { start: 0, end: 0, total: 1 },
      Buffer.from("x"),
    );
  };
  const placed = async () => {
    const status = await drive.getUploadStatus(TOKEN, sessionUri);
    assert.ok(status.status === "complete");
    return status.file;
  };
  return { ...ctx, target, session, send, placed };
}

test("finalize: DB write fails after the Drive move, so the session stays unfinished and a retry completes it", async () => {
  const { db, rows, writes, session, target, send, placed, drive } =
    await pendingFilesUpload();
  failOnce(db, "update", "db down", true);
  await assert.rejects(send(), /db down/);
  assert.ok(!writes.some((w) => w.values?.status === "complete"));
  const file = await placed();
  assert.equal(file.parentId, target.id);
  assert.equal(file.name, "b.pdf");

  drive.callLog.length = 0;
  const retry = send();
  rows.push([{ ...session, status: "complete", driveFileId: file.id }]);
  assert.equal((await retry).status, "complete");
  assert.equal(writes.at(-1)!.values?.status, "complete");
  assert.ok(!drive.callLog.includes("move"));
  assert.ok(!drive.callLog.includes("rename"));
});

test("finalize: rename fails after the Drive move, so nothing is written and a retry completes it", async () => {
  const { drive, rows, writes, session, target, send, placed } =
    await pendingFilesUpload();
  failOnce(drive, "rename", "drive down");
  await assert.rejects(send(), /drive down/);
  assert.equal(writes.length, 0);
  assert.ok(drive.callLog.includes("move"));

  const retry = send();
  rows.push([{ ...session, status: "complete", driveFileId: "x" }]);
  assert.equal((await retry).status, "complete");
  const file = await placed();
  assert.equal(file.name, "b.pdf");
  assert.equal(file.parentId, target.id);
  assert.equal(writes.at(-1)!.values?.status, "complete");
});

test("finalize: the complete write is the last write, after every Drive call", async () => {
  const { drive, rows, writes, session, send } = await pendingFilesUpload();
  const done = send();
  rows.push([{ ...session, status: "complete", driveFileId: "x" }]);
  await done;
  assert.equal(writes.length, 1);
  assert.equal(writes[0]!.values?.status, "complete");
  assert.deepEqual(
    drive.callLog.filter((c) => c === "move" || c === "rename"),
    ["move", "rename"],
  );
});

test("gig finalize: song link fails after the move, so the session stays unfinished and a retry completes it", async () => {
  const { drive, root, media, uploads, rows, writes, band } = setup();
  const folder = drive.seedFolder("Stage", root.id);
  const { sessionUri } = await drive.startResumableUpload(TOKEN, {
    name: "a.pdf",
    mimeType: "application/pdf",
    parentId: root.id,
    totalSize: 1,
  });
  const session = {
    ...base,
    gigId: "g1",
    folderId: "f1",
    songId: "song1",
    status: "uploading",
    fileName: "b.pdf",
    bytesReceived: 0,
    driveSessionUrl: sessionUri,
  };
  const inserted = {
    id: "m1",
    bandId: BAND,
    name: "b.pdf",
    mimeType: "application/pdf",
    sizeBytes: 1,
    missing: false,
    songId: null,
    createdAt: new Date(0),
    thumbnailUrl: null,
  };
  const send = () => {
    rows.push(
      [session],
      [band],
      [session],
      [{ driveFolderId: folder.id }],
      [{ id: "song1" }],
      [inserted],
    );
    return uploads.chunk(
      BAND,
      session.id,
      OWNER,
      { start: 0, end: 0, total: 1 },
      Buffer.from("x"),
    );
  };
  failOnce(media, "linkSong", "link down");
  await assert.rejects(send(), /link down/);
  assert.ok(drive.callLog.includes("move"));
  assert.ok(!writes.some((w) => w.values?.status === "complete"));

  media.linkSong = async () => [];
  const retry = send();
  rows.push([{ ...session, status: "complete", mediaItemId: "m1" }]);
  assert.equal((await retry).status, "complete");
  assert.equal(writes.at(-1)!.values?.status, "complete");
});
