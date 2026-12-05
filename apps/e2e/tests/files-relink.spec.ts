import { USERS } from "@greenroom/db";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import {
  BAND,
  FakeDrive,
  clientFor,
  linkDrive,
  setupDrive,
} from "./api-media-helpers.js";
import { fakeGoogleConsent } from "./google-helpers.js";

// Route stubs cannot intercept requests from a page controlled by the service worker (WebKit).
test.use({ serviceWorkers: "block" });

let ava: APIRequestContext;
let oldRootId: string;
let oldFolderId: string;

const row = (page: Page, name: string) =>
  page.locator(`[data-testid="file-row"][data-name="${name}"]:visible`);
const notFound = (page: Page) =>
  page.getByText("Folder not found").filter({ visible: true });

async function makeFolder(name: string): Promise<string> {
  const res = await ava.post(`/bands/${BAND}/files/folders`, {
    data: { parentId: "root", name },
  });
  expect(res.ok()).toBe(true);
  return (await res.json()).id;
}

async function disconnectDrive() {
  const res = await ava.delete(`/bands/${BAND}/integrations/google/drive`);
  expect(res.status()).toBe(204);
}

/** Creates a band folder in the picker and keeps the default gigs folder. */
async function createBandFolder(page: Page) {
  const picker = page.getByTestId("drive-picker");
  await picker.getByLabel("New folder").fill("Fresh band folder");
  await picker.getByRole("button", { name: "Create" }).click();
  await picker.getByRole("button", { name: "Confirm" }).click();
  await expect(picker).toBeHidden();
}

async function expectNewRoot(page: Page) {
  await expect(page).toHaveURL(/\/files$/);
  await expect(row(page, "Gigs")).toBeVisible();
  await expect(row(page, "Old charts")).toHaveCount(0);
  await expect(notFound(page)).toHaveCount(0);
}

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  ava = await clientFor(testApi, USERS.ava.email);
  oldRootId = (await setupDrive(ava)).folderId;
  oldFolderId = await makeFolder("Old charts");
});

test("linking Drive at an old folder address lands on the new Files root", async ({
  page,
  isMobile,
}) => {
  test.skip(!!isMobile, "WebKit does not reliably apply page.route");
  await disconnectDrive();
  await fakeGoogleConsent(page);
  await page.goto(`/files/${oldFolderId}`);
  await page.getByRole("button", { name: "Link Google Drive" }).click();
  await createBandFolder(page);
  await expectNewRoot(page);
});

test("choosing a new band folder at an old folder address lands on the new Files root", async ({
  page,
}) => {
  await disconnectDrive();
  await linkDrive(ava);
  await page.goto(`/files/${oldFolderId}`);
  await page.getByRole("button", { name: "Choose folder" }).click();
  await createBandFolder(page);
  await expectNewRoot(page);
});

test("changing the band folder in settings shows the new root on Files", async ({
  page,
  isMobile,
}) => {
  const filesTab = page
    .getByTestId(isMobile ? "bottom-tab-bar" : "top-tabs")
    .getByRole("link", { name: "Files" });
  await page.goto("/files");
  await expect(row(page, "Old charts")).toBeVisible();
  await page.evaluate(() => {
    (window as unknown as { noReload: boolean }).noReload = true;
  });

  // In-app navigation keeps the old root listing in the query cache.
  await page.getByRole("button", { name: "Profile and settings" }).click();
  await page.getByRole("menuitem", { name: "Settings" }).click();
  await page.getByRole("tab", { name: "Connections" }).click();
  await page.getByRole("button", { name: "Change folder" }).click();
  await createBandFolder(page);
  await expect(page).toHaveURL(/\/settings/);

  await filesTab.click();
  await expectNewRoot(page);
  expect(
    await page.evaluate(
      () => (window as unknown as { noReload?: boolean }).noReload,
    ),
  ).toBe(true);
});

test("a folder trashed or moved out in Drive still says Folder not found by link", async ({
  page,
}) => {
  const movedId = await makeFolder("Moved away");
  const drive = await FakeDrive.create();
  await drive.external({ action: "trash", fileId: oldFolderId });
  await drive.external({ action: "move", fileId: movedId, parentId: "root" });

  for (const id of [oldFolderId, movedId]) {
    expect(id).not.toBe(oldRootId);
    await page.goto(`/files/${id}`);
    await expect(notFound(page)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/files/${id}$`));
  }
  await page.getByRole("link", { name: "Back to Files" }).click();
  await expect(page).toHaveURL(/\/files$/);
  await expect(row(page, "Gigs")).toBeVisible();
});
