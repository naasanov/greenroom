import { USERS } from "@greenroom/db";
import type { APIRequestContext } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import {
  BAND,
  DRIVE,
  FakeDrive,
  PNG,
  clientFor,
  setupDrive,
} from "./api-media-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const FILES = `/bands/${BAND}/files`;
const trashUrl = `${FILES}/items/trash`;
const moveUrl = `${FILES}/items/move`;
const photo = {
  multipart: { photo: { name: "p.png", mimeType: "image/png", buffer: PNG } },
};

interface Listed {
  id: string;
  name: string;
  isPhotosFolder: boolean;
}

async function rootItems(api: APIRequestContext): Promise<Listed[]> {
  const res = await api.get(`${FILES}/folder`);
  expect(res.status()).toBe(200);
  return (await res.json()).items;
}

async function setup(testApi: TestApi) {
  await testApi.seed("band");
  const ava = await clientFor(testApi, USERS.ava.email);
  const status = await setupDrive(ava);
  const fake = await FakeDrive.create();
  return { ava, status, fake };
}

test("listing flags only Profile photos as the photos folder", async ({
  testApi,
}) => {
  const { ava, status } = await setup(testApi);
  const items = await rootItems(ava);
  const flagged = items.filter((i) => i.isPhotosFolder);
  expect(flagged.map((i) => i.id)).toEqual([status.photosFolderId]);
  expect(flagged[0]!.name).toBe("Profile photos");
});

test("Profile photos can never move, as an item or a destination", async ({
  testApi,
}) => {
  const { ava, status, fake } = await setup(testApi);
  const notes = await fake.external({
    action: "folder",
    name: "Notes",
    parentId: status.folderId,
  });
  const file = await fake.external({
    action: "add",
    name: "a.txt",
    parentId: status.folderId,
  });
  const item = await ava.post(moveUrl, {
    data: { ids: [status.photosFolderId], folderId: notes.id },
  });
  expect(item.status()).toBe(409);
  expect((await item.json()).code).toBe("FILES_MOVE_PROTECTED");
  const dest = await ava.post(moveUrl, {
    data: { ids: [file.id], folderId: status.photosFolderId },
  });
  expect(dest.status()).toBe(422);
  expect((await dest.json()).code).toBe("FILES_MOVE_INVALID_TARGET");
});

test("an empty Profile photos can be trashed and the next photo upload recreates it", async ({
  testApi,
}) => {
  const { ava, status, fake } = await setup(testApi);

  const trashed = await ava.post(trashUrl, {
    data: { ids: [status.photosFolderId] },
  });
  expect(trashed.status()).toBe(200);
  expect(await trashed.json()).toEqual({ trashed: 1 });
  expect((await rootItems(ava)).some((i) => i.name === "Profile photos")).toBe(
    false,
  );

  const up = await ava.put(`/bands/${BAND}/photo`, photo);
  expect(up.status()).toBe(200);
  const items = await rootItems(ava);
  const recreated = items.filter((i) => i.name === "Profile photos");
  expect(recreated).toHaveLength(1);
  expect(recreated[0]!.id).not.toBe(status.photosFolderId);
  expect(recreated[0]!.isPhotosFolder).toBe(true);
  const files = await fake.files();
  const uploaded = files.find(
    (f) => f.parentId === recreated[0]!.id && !f.trashed,
  );
  expect(uploaded).toBeTruthy();
  const after = await (await ava.get(`${DRIVE}/status`)).json();
  expect(after.photosFolderId).toBe(recreated[0]!.id);
});

test("a non-empty Profile photos is refused", async ({ testApi }) => {
  const { ava, status, fake } = await setup(testApi);
  expect((await ava.put(`/bands/${BAND}/photo`, photo)).status()).toBe(200);

  const res = await ava.post(trashUrl, {
    data: { ids: [status.photosFolderId] },
  });
  expect(res.status()).toBe(409);
  expect((await res.json()).code).toBe("FILES_GIG_FOLDER_PROTECTED");
  const folder = (await fake.files()).find(
    (f) => f.id === status.photosFolderId,
  );
  expect(folder?.trashed).toBe(false);
});

test("an upload after trashing reuses a live folder named Profile photos", async ({
  testApi,
}) => {
  const { ava, status, fake } = await setup(testApi);
  expect(
    (
      await ava.post(trashUrl, { data: { ids: [status.photosFolderId] } })
    ).status(),
  ).toBe(200);
  const manual = await fake.external({
    action: "folder",
    name: "Profile photos",
    parentId: status.folderId,
  });

  expect((await ava.put(`/bands/${BAND}/photo`, photo)).status()).toBe(200);
  const live = (await fake.files()).filter(
    (f) => f.name === "Profile photos" && !f.trashed,
  );
  expect(live.map((f) => f.id)).toEqual([manual.id]);
  const after = await (await ava.get(`${DRIVE}/status`)).json();
  expect(after.photosFolderId).toBe(manual.id);
});
