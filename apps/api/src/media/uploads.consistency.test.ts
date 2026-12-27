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
    delete: writer("delete"),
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

/** Makes the next `n`th db.update call (1-based) throw once; others pass through. */
function failUpdate(db: Database, nth: number) {
  const real = db.update.bind(db);
  let calls = 0;
  (db as unknown as { update: unknown }).update = (...args: unknown[]) => {
    calls += 1;
    if (calls === nth) throw new Error("db down");
    return (real as (...a: unknown[]) => unknown)(...args);
  };
}

const failOnce = <T extends object, K extends keyof T>(obj: T, key: K) => {
  const real = obj[key] as (...a: unknown[]) => Promise<unknown>;
  let armed = true;
  (obj as Record<K, unknown>)[key] = async (...args: unknown[]) => {
    if (armed) {
      armed = false;
      throw new Error("drive down");
    }
    return real.apply(obj, args);
  };
};

const base = {
  gigId: null,
  bandId: BAND,
  uploadedByUserId: USER,
  nameCustomized: false,
  createdAt: new Date(0),
  updatedAt: new Date(0),
};

function completeFilesRow(driveFileId: string) {
  return {
    ...base,
    id: "s1",
    status: "complete",
    fileName: "old.pdf",
    mimeType: "application/pdf",
    totalBytes: 1,
    driveFileId,
  };
}

test("a Files rename whose DB write fails leaves Drive and the row on the old name, and a retry renames both", async () => {
  const { drive, root, db, uploads, rows, writes, band } = setup();
  const file = drive.seedFile("old.pdf", root.id, "x", "application/pdf");
  const row = completeFilesRow(file.id);
  failUpdate(db, 1);
  rows.push([row]);
  await assert.rejects(
    uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" }),
    /db down/,
  );
  assert.ok(!drive.callLog.includes("rename"));

  writes.length = 0;
  rows.push([row], [{ ...row, fileName: "new.pdf" }], [band]);
  const out = await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  assert.equal(out.fileName, "new.pdf");
  const res = await drive.getFile(TOKEN, file.id);
  assert.equal(res.status === "ok" && res.file.name, "new.pdf");
});

test("a Files rename whose Drive call fails restores the row, and a retry renames both", async () => {
  const { drive, root, uploads, rows, writes, band } = setup();
  const file = drive.seedFile("old.pdf", root.id, "x", "application/pdf");
  const row = completeFilesRow(file.id);
  failOnce(drive, "rename");
  rows.push([row], [{ ...row, fileName: "new.pdf" }], [band]);
  await assert.rejects(
    uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" }),
    /drive down/,
  );
  assert.deepEqual(
    writes.map((w) => [w.op, w.values?.fileName, w.values?.nameCustomized]),
    [
      ["update", "new.pdf", true],
      ["update", "old.pdf", false],
    ],
  );
  const before = await drive.getFile(TOKEN, file.id);
  assert.equal(before.status === "ok" && before.file.name, "old.pdf");

  rows.push([row], [{ ...row, fileName: "new.pdf" }], [band]);
  await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  const after = await drive.getFile(TOKEN, file.id);
  assert.equal(after.status === "ok" && after.file.name, "new.pdf");
});

test("a Files rename whose restore also fails is repaired by a retry of the same patch", async () => {
  const { drive, root, db, uploads, rows, band } = setup();
  const file = drive.seedFile("old.pdf", root.id, "x", "application/pdf");
  const row = completeFilesRow(file.id);
  failOnce(drive, "rename");
  failUpdate(db, 2);
  rows.push([row], [{ ...row, fileName: "new.pdf" }], [band]);
  await assert.rejects(
    uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" }),
    /drive down/,
  );
  rows.push([{ ...row, fileName: "new.pdf" }], [{ ...row }], [band]);
  await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  const after = await drive.getFile(TOKEN, file.id);
  assert.equal(after.status === "ok" && after.file.name, "new.pdf");
});

test("a pending Files rename touches only the row", async () => {
  const { drive, uploads, rows, writes } = setup();
  const row = { ...completeFilesRow("none"), status: "uploading" };
  rows.push([row], [{ ...row, fileName: "new.pdf" }]);
  await uploads.patch(BAND, row.id, OWNER, { fileName: "new.pdf" });
  assert.equal(writes.length, 1);
  assert.equal(drive.callLog.length, 0);
});

/** A Files session whose Drive upload finished in the band root, bound for `target`. */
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
    id: "s1",
    status: "uploading",
    fileName: "b.pdf",
    mimeType: "application/pdf",
    totalBytes: 1,
    bytesReceived: 0,
    targetDriveFolderId: target.id,
    driveSessionUrl: sessionUri,
  };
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
  return { ...ctx, target, session, send };
}

test("Files completion whose DB write fails after the move stays unfinished, and a resent chunk completes it", async () => {
  const { drive, db, rows, writes, session, target, send } =
    await pendingFilesUpload();
  failUpdate(db, 1);
  await assert.rejects(send(), /db down/);
  assert.ok(!writes.some((w) => w.values?.status === "complete"));
  const status = await drive.getUploadStatus(TOKEN, session.driveSessionUrl);
  assert.ok(status.status === "complete");
  assert.equal(status.file.parentId, target.id);
  assert.equal(status.file.name, "b.pdf");

  const retry = send();
  rows.push([{ ...session, status: "complete", driveFileId: "x" }]);
  assert.equal((await retry).status, "complete");
  assert.equal(writes.at(-1)!.values?.status, "complete");
});

test("Files completion whose rename fails after the move stays unfinished, and a resent chunk completes it", async () => {
  const { drive, rows, writes, session, target, send } =
    await pendingFilesUpload();
  failOnce(drive, "rename");
  await assert.rejects(send(), /drive down/);
  assert.equal(writes.length, 0);
  assert.ok(drive.callLog.includes("move"));

  const retry = send();
  rows.push([{ ...session, status: "complete", driveFileId: "x" }]);
  const done = await retry;
  assert.equal(done.status, "complete");
  assert.equal(done.file?.name, "b.pdf");
  const status = await drive.getUploadStatus(TOKEN, session.driveSessionUrl);
  assert.ok(status.status === "complete");
  assert.equal(status.file.name, "b.pdf");
  assert.equal(status.file.parentId, target.id);
});

test("gig completion whose song link fails after the move stays unfinished, and a retry completes it", async () => {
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
    id: "s1",
    gigId: "g1",
    folderId: "f1",
    songId: "song1",
    status: "uploading",
    fileName: "b.pdf",
    mimeType: "application/pdf",
    totalBytes: 1,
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
  failOnce(media, "linkSong");
  await assert.rejects(send(), /drive down/);
  assert.deepEqual(
    writes.map((w) => w.op),
    ["insert"],
  );
  assert.ok(drive.callLog.includes("move"));

  media.linkSong = async () => [];
  rows.push(
    [session],
    [band],
    [session],
    [{ driveFolderId: folder.id }],
    [{ id: "song1" }],
    [inserted],
    [{ ...session, status: "complete", mediaItemId: "m1" }],
  );
  const done = await uploads.chunk(
    BAND,
    session.id,
    OWNER,
    { start: 0, end: 0, total: 1 },
    Buffer.from("x"),
  );
  assert.equal(done.status, "complete");
  assert.deepEqual(
    writes.map((w) => w.op),
    ["insert", "insert", "update"],
  );
});
