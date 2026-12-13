import assert from "node:assert/strict";
import { once } from "node:events";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { ServiceUnavailableException } from "@nestjs/common";
import type { Response } from "express";
import type { Database } from "@greenroom/db";
import {
  DriveAncestryCache,
  FakeGoogleDriveAdapter,
} from "../integrations/index.js";
import { FilesService } from "../files/files.service.js";
import type { GoogleLinksService } from "../google-connect/index.js";
import type { JobsService } from "../jobs/index.js";
import { DriveStructureService } from "./drive-structure.service.js";
import { HeicBackfillService } from "./heic-backfill.service.js";
import { HeicConversionService } from "./heic-conversion.service.js";
import type { HeicConverterService } from "./heic-converter.service.js";
import { MediaZipService } from "./media-zip.service.js";
import { MediaService } from "./media.service.js";
import { ProfilePhotosService } from "./profile-photos.service.js";
import { UploadsService } from "./uploads.service.js";

const TOKEN = "t";
const BAND = "00000000-0000-4000-8000-000000000001";
const USER = "00000000-0000-4000-8000-000000000002";

/** Each select, update or insert resolves to the next queued rows; writes are recorded. */
function stubDb() {
  const rows: unknown[][] = [];
  const writes: { op: string; values?: Record<string, unknown> }[] = [];
  const query = (write?: (typeof writes)[number]) => {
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
  return {
    drive,
    root,
    db,
    rows,
    writes,
    links,
    structure,
    heic,
    media,
    uploads,
    band,
  };
}

const isUnavailable = (err: unknown) =>
  err instanceof ServiceUnavailableException &&
  (err.getResponse() as { code?: string }).code === "DRIVE_UNAVAILABLE";

const definitive = (drive: FakeGoogleDriveAdapter) => {
  drive.getFile = async () => {
    throw Object.assign(new Error("forbidden"), { status: 403 });
  };
};

test("a file lookup is a 503 when transient and rethrows a definitive error", async () => {
  const { drive, structure } = setup();
  assert.equal((await structure.lookupFile(TOKEN, "nope")).status, "not-found");
  drive.failGetFile(null, 1);
  await assert.rejects(structure.lookupFile(TOKEN, "nope"), isUnavailable);
  definitive(drive);
  await assert.rejects(structure.lookupFile(TOKEN, "nope"), /forbidden/);
});

test("choosing the band folder fails with a 503 before anything is created", async () => {
  const { drive, root, structure, writes } = setup();
  drive.failGetFile(root.id);
  drive.callLog = [];
  await assert.rejects(structure.setRootFolder(BAND, root.id), isUnavailable);
  assert.deepEqual(drive.callLog, ["getFile"]);
  assert.equal(writes.length, 0);
});

test("the gone-from-Drive check marks nothing during an outage", async () => {
  const { drive, root, media, rows, writes, band } = setup();
  const file = drive.externalAddFile("a.jpg", root.id, "x", "image/jpeg");
  drive.externalTrash(file.id);
  drive.download = async () => ({ status: "not-found" });
  const item = { id: "i1", driveFileId: file.id, missing: false };
  const open = () => {
    rows.push([item], [band]);
    return media.openItem(BAND, item.id, "content");
  };

  drive.failGetFile(file.id, 1);
  await assert.rejects(open(), isUnavailable);
  assert.equal(writes.length, 0);

  await assert.rejects(open(), /no longer in Drive/);
  assert.equal(writes.length, 1);
  assert.ok(writes[0]!.values?.trashedAt);
});

test("a completed Files upload is neither cancelled nor restarted during an outage", async () => {
  const { drive, root, uploads, rows, writes, band } = setup();
  const file = drive.externalAddFile("a.pdf", root.id, "x", "application/pdf");
  const done = {
    id: "s1",
    gigId: null,
    status: "complete",
    driveFileId: file.id,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  const create = () => {
    rows.push([band], [], [done]);
    return uploads.createInFolder(BAND, USER, {
      fileName: "a.pdf",
      mimeType: "application/pdf",
      totalBytes: 1,
      fingerprint: "f",
      folderId: "root",
    });
  };

  drive.failGetFile(file.id, 1);
  await assert.rejects(create(), isUnavailable);
  assert.equal(writes.length, 0);

  drive.externalTrash(file.id);
  rows.push([band], [], [done], [], [{ ...done, status: "pending" }]);
  await uploads.createInFolder(BAND, USER, {
    fileName: "a.pdf",
    mimeType: "application/pdf",
    totalBytes: 1,
    fingerprint: "f",
    folderId: "root",
  });
  assert.deepEqual(
    writes.map((w) => [w.op, w.values?.status]),
    [
      ["update", "cancelled"],
      ["insert", "pending"],
    ],
  );
});

test("HEIC completion is a 503 before any change, and a resent chunk finishes it", async () => {
  const { drive, root, uploads, rows, writes, band } = setup();
  const { sessionUri } = await drive.startResumableUpload(TOKEN, {
    name: "a.heic",
    mimeType: "image/heic",
    parentId: root.id,
    totalSize: 1,
  });
  const sent = await drive.uploadChunk(TOKEN, sessionUri, {
    start: 0,
    end: 0,
    total: 1,
    data: Buffer.from("x"),
  });
  assert.equal(sent.status, "complete");
  const fileId = sent.status === "complete" ? sent.file.id : "";
  const session = {
    id: "s1",
    gigId: null,
    status: "uploading",
    uploadedByUserId: USER,
    fileName: "a.heic",
    mimeType: "image/heic",
    totalBytes: 1,
    targetDriveFolderId: root.id,
    driveSessionUrl: sessionUri,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  rows.push([band], [], [session], [session]);
  drive.failGetFile(fileId);
  drive.callLog = [];
  await assert.rejects(
    uploads.createInFolder(BAND, USER, {
      fileName: "a.heic",
      mimeType: "image/heic",
      totalBytes: 1,
      fingerprint: "f",
      folderId: "root",
    }),
    isUnavailable,
  );
  assert.ok(!drive.callLog.some((c) => c === "move" || c === "rename"));
  assert.equal(writes.length, 0);

  const resend = () => {
    rows.push([session], [band], [session]);
    return uploads.chunk(
      BAND,
      session.id,
      { userId: USER },
      { start: 0, end: 0, total: 1 },
      Buffer.from("x"),
    );
  };
  await assert.rejects(resend(), isUnavailable);
  assert.equal(writes.length, 0);

  drive.clearFailures();
  const stored = { ...session, status: "complete", driveFileId: fileId };
  const done = resend();
  rows.push([stored]);
  assert.equal((await done).status, "complete");
  assert.equal(writes[0]!.values?.status, "complete");
});

test("a member photo type lookup is a 503 during an outage and closes the download", async () => {
  const { drive, root, db, structure, rows, band } = setup();
  const file = drive.externalAddFile("p.jpg", root.id, "x", "image/png");
  const photos = new ProfilePhotosService(db, structure);
  const open = () => {
    rows.push([{ photoDriveFileId: file.id }], [band]);
    return photos.openMemberPhoto(BAND, USER);
  };
  const download = drive.download.bind(drive);
  let stream: { destroyed: boolean } | undefined;
  drive.download = async (...args) => {
    const res = await download(...args);
    if (res.status === "ok") stream = res.stream;
    return res;
  };

  drive.failGetFile(file.id, 1);
  await assert.rejects(open(), isUnavailable);
  assert.equal(stream?.destroyed, true);
  assert.equal((await open()).mimeType, "image/png");
});

test("HEIC conversion and backfill keep the original during an outage", async () => {
  const { drive, root, db, links, heic, rows, writes } = setup();
  const file = drive.externalAddFile("a.heic", root.id, "x", "image/heic");
  drive.failGetFile(file.id);
  drive.callLog = [];
  assert.deepEqual(await heic.convert(TOKEN, file), {
    file,
    converted: false,
  });
  const backfill = new HeicBackfillService(db, drive, links, heic);
  rows.push([
    {
      id: "i1",
      bandId: BAND,
      driveFileId: file.id,
      name: "a.heic",
      mimeType: "image/heic",
    },
  ]);
  assert.equal((await backfill.run()).kept, 1);
  assert.deepEqual(drive.callLog, ["getFile", "getFile"]);
  assert.equal(writes.length, 0);
});

const uuid = (n: number) => `00000000-0000-4000-8000-0000000000${10 + n}`;

test("Files content and thumbnail fetches are a 503 during an outage", async () => {
  const { drive, root, db, structure, rows, band } = setup();
  const file = drive.externalAddFile("a.jpg", root.id, "x", "image/jpeg");
  const files = new FilesService(db, structure);
  const open = (kind: "content" | "thumbnail") => {
    rows.push([band]);
    return files.open(BAND, file.id, kind);
  };

  drive.failDownload(file.id, 1);
  await assert.rejects(open("content"), isUnavailable);
  drive.failGetThumbnail(file.id, 1);
  await assert.rejects(open("thumbnail"), isUnavailable);
  assert.equal((await open("content")).result.status, "ok");
  assert.equal((await open("thumbnail")).result.status, "ok");

  drive.download = async () => {
    throw Object.assign(new Error("unauthorized"), { status: 401 });
  };
  await assert.rejects(open("content"), /unauthorized/);
});

test("gig media fetches are a 503 during an outage and mark nothing", async () => {
  const { drive, root, media, rows, writes, band } = setup();
  const file = drive.externalAddFile("a.jpg", root.id, "x", "image/jpeg");
  const item = { id: "i1", driveFileId: file.id, missing: false };
  const open = (kind: "content" | "thumbnail") => {
    rows.push([item], [band]);
    return media.openItem(BAND, item.id, kind);
  };

  drive.failDownload(file.id, 1);
  await assert.rejects(open("content"), isUnavailable);
  drive.failGetThumbnail(file.id, 1);
  await assert.rejects(open("thumbnail"), isUnavailable);
  assert.equal(writes.length, 0);
  assert.equal((await open("content")).result.status, "ok");
});

test("band and member photo fetches are a 503 during an outage", async () => {
  const { drive, root, db, structure, rows, band } = setup();
  const file = drive.externalAddFile("p.jpg", root.id, "x", "image/png");
  const photos = new ProfilePhotosService(db, structure);
  drive.failDownload(file.id);

  rows.push([{ photoDriveFileId: file.id }], [band]);
  await assert.rejects(photos.openBandPhoto(BAND), isUnavailable);
  rows.push([{ photoDriveFileId: file.id }], [band]);
  await assert.rejects(photos.openMemberPhoto(BAND, USER), isUnavailable);
});

function zipSetup(names: string[]) {
  const ctx = setup();
  const items = names.map((name, i) => ({
    id: uuid(i),
    gigId: "g1",
    name,
    missing: false,
    driveFileId: ctx.drive.externalAddFile(name, ctx.root.id, `body-${name}`)
      .id,
  }));
  const zip = new MediaZipService(ctx.db, ctx.structure);
  const run = async () => {
    const headers: string[] = [];
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    const res = Object.assign(out, {
      setHeader: (name: string) => void headers.push(name),
    });
    ctx.rows.push([...items], [ctx.band], [{ title: "Gig" }]);
    const result = zip.stream(
      BAND,
      items.map((i) => i.id).join(","),
      res as unknown as Response,
    );
    return {
      headers,
      done: async () => {
        const ended = once(out, "end");
        out.on("data", (c: Buffer) => chunks.push(c));
        await result;
        await ended;
        return Buffer.concat(chunks).toString("latin1");
      },
      result,
    };
  };
  return { ...ctx, items, run };
}

test("a zip is a 503 before any header when the first download fails", async () => {
  const { drive, items, run } = zipSetup(["a.bin", "b.bin"]);
  drive.failDownload(items[0]!.driveFileId);
  const zip = await run();
  await assert.rejects(zip.result, isUnavailable);
  assert.deepEqual(zip.headers, []);

  drive.clearFailures();
  drive.externalDelete(items[0]!.driveFileId);
  drive.failDownload(items[1]!.driveFileId);
  const gone = await run();
  await assert.rejects(gone.result, isUnavailable);
  assert.deepEqual(gone.headers, []);
});

test("a started zip lists unfetched files apart from files gone from Drive", async () => {
  const { drive, items, run } = zipSetup([
    "a.bin",
    "gone.bin",
    "flaky.bin",
    "d.bin",
  ]);
  drive.externalDelete(items[1]!.driveFileId);
  drive.failDownload(items[2]!.driveFileId);
  const body = await (await run()).done();
  assert.ok(body.includes("body-a.bin") && body.includes("body-d.bin"));
  assert.ok(
    body.includes(
      "no longer in Google Drive:\n- gone.bin\n\n" +
        "These files could not be fetched, try again:\n- flaky.bin\n",
    ),
  );
});
