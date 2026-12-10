import assert from "node:assert/strict";
import { test } from "node:test";
import { ServiceUnavailableException } from "@nestjs/common";
import {
  DriveAncestryCache,
  FakeGoogleDriveAdapter,
} from "../integrations/index.js";
import { DriveStructureService } from "./drive-structure.service.js";

const TOKEN = "t";

function setup() {
  const drive = new FakeGoogleDriveAdapter();
  const root = drive.seedFolder("Band", "root");
  const sub = drive.seedFolder("Charts", root.id);
  const service = new DriveStructureService(
    null as never,
    drive,
    null as never,
    new DriveAncestryCache(),
  );
  return { drive, service, root, sub };
}

test("a live folder resolves its chain up to the root", async () => {
  const { service, root, sub } = setup();
  const chain = await service.ancestry(TOKEN, sub.id, root.id);
  assert.deepEqual(
    chain?.map((f) => f.name),
    ["Charts", "Band"],
  );
});

test("missing, trashed and outside folders read as null", async () => {
  const { drive, service, root, sub } = setup();
  const outside = drive.seedFolder("Elsewhere", "root");
  const gone = drive.seedFolder("Gone", root.id);
  await drive.trash(TOKEN, gone.id);
  assert.equal(await service.ancestry(TOKEN, "nope", root.id), null);
  assert.equal(await service.ancestry(TOKEN, gone.id, root.id), null);
  assert.equal(await service.ancestry(TOKEN, outside.id, root.id), null);
  assert.ok(await service.ancestry(TOKEN, sub.id, root.id));
});

test("an upstream failure anywhere in the walk is a retryable 503, not null", async () => {
  const { drive, service, root, sub } = setup();
  for (const failing of [sub.id, root.id]) {
    drive.clearFailures();
    drive.failGetFile(failing);
    await assert.rejects(
      service.ancestry(TOKEN, sub.id, root.id),
      (err: unknown) =>
        err instanceof ServiceUnavailableException &&
        (err.getResponse() as { code?: string }).code === "DRIVE_UNAVAILABLE",
    );
  }
});

test("a limited failure recovers on the next call", async () => {
  const { drive, service, root, sub } = setup();
  drive.failGetFile(null, 1);
  await assert.rejects(service.ancestry(TOKEN, sub.id, root.id));
  assert.ok(await service.ancestry(TOKEN, sub.id, root.id));
});

test("a definitive 4xx from Drive still reads as not found", async () => {
  const { drive, service, root, sub } = setup();
  drive.getFile = async () => {
    throw Object.assign(new Error("forbidden"), { status: 403 });
  };
  assert.equal(await service.ancestry(TOKEN, sub.id, root.id), null);
});
