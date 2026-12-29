import { USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { WEB_URL } from "../src/env.js";
import { FakeDrive, clientFor, setupDrive } from "./api-media-helpers.js";

// Folder addresses read /files/<name-slug>-<driveId>; the id resolves, the name is cosmetic.
test.use({ serviceWorkers: "block" });

const UNICODE = "Café: Déjà Vu / 2027 (live!)";

let fake: FakeDrive;
let rootId: string;
let notesId: string;
let oldTakesId: string;
let unicodeId: string;
let cjkId: string;

const crumbs = (page: Page) => page.getByTestId("files-breadcrumbs");
const current = (page: Page) =>
  crumbs(page).locator('[aria-current="page"]:visible');
const canonical = (slug: string, id: string) =>
  new RegExp(`/files/${slug}-${id}$`);

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const ava = await clientFor(testApi, USERS.ava.email);
  fake = await FakeDrive.create();
  rootId = (await setupDrive(ava)).folderId;
  const folder = (name: string, parentId: string) =>
    fake.external({ action: "folder", name, parentId });
  notesId = (await folder("Rehearsal Notes", rootId)).id;
  oldTakesId = (await folder("Old Takes", notesId)).id;
  unicodeId = (await folder(UNICODE, rootId)).id;
  cjkId = (await folder("日本語", rootId)).id;
  await fake.external({
    action: "add",
    name: "take-1.txt",
    parentId: notesId,
    mimeType: "text/plain",
    content: "take",
  });
});

test("opening folders moves to name-and-id addresses", async ({ page }) => {
  await page.goto("/files");
  await page.getByRole("link", { name: "Open Rehearsal Notes" }).click();
  await expect(page).toHaveURL(canonical("rehearsal-notes", notesId));
  await page.getByRole("link", { name: "Open Old Takes" }).click();
  await expect(page).toHaveURL(canonical("old-takes", oldTakesId));
  await expect(current(page)).toHaveText("Old Takes");
  // Breadcrumbs use the same form, and the root stays /files.
  await expect(
    crumbs(page).getByRole("link", { name: "Files" }),
  ).toHaveAttribute("href", "/files");
  await expect(
    crumbs(page).getByRole("link", { name: "Rehearsal Notes" }),
  ).toHaveAttribute("href", `/files/rehearsal-notes-${notesId}`);
});

test("a Drive id contains hyphens and still resolves from the new address", async ({
  page,
}) => {
  expect(notesId).toContain("-");
  await page.goto(`/files/rehearsal-notes-${notesId}`);
  await expect(current(page)).toHaveText("Rehearsal Notes");
  await expect(page).toHaveURL(canonical("rehearsal-notes", notesId));
  await expect(
    page.locator('[data-testid="file-row"][data-name="take-1.txt"]:visible'),
  ).toBeVisible();
});

test("an old id-only link resolves and is replaced by the canonical address", async ({
  page,
}) => {
  await page.goto("/files");
  await page.goto(`/files/${notesId}`);
  await expect(page).toHaveURL(canonical("rehearsal-notes", notesId));
  await expect(current(page)).toHaveText("Rehearsal Notes");
  // Replaced, not pushed: Back leaves for the page before the old link.
  await page.goBack();
  await expect(page).toHaveURL(/\/files$/);
});

test("a stale or missing name part redirects to the current name", async ({
  page,
}) => {
  await page.goto(`/files/some-old-name-${notesId}`);
  await expect(page).toHaveURL(canonical("rehearsal-notes", notesId));
  await expect(current(page)).toHaveText("Rehearsal Notes");

  await fake.external({ action: "rename", fileId: notesId, name: "Set Lists" });
  await page.goto(`/files/rehearsal-notes-${notesId}`);
  await expect(page).toHaveURL(canonical("set-lists", notesId));
  await expect(current(page)).toHaveText("Set Lists");
});

test("names with unicode and punctuation get an ascii slug, empty ones fall back", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("link", { name: `Open ${UNICODE}` }).click();
  await expect(page).toHaveURL(canonical("cafe-deja-vu-2027-live", unicodeId));
  await expect(current(page)).toHaveText(UNICODE);

  await page.goto("/files");
  await page.getByRole("link", { name: "Open 日本語" }).click();
  await expect(page).toHaveURL(canonical("folder", cjkId));
  await expect(current(page)).toHaveText("日本語");
});

test("the file query survives the redirect", async ({ page }) => {
  const file = await fake.byName("take-1.txt");
  await page.goto(`/files/${notesId}?file=${file!.id}`);
  await expect(page).toHaveURL(
    new RegExp(`/files/rehearsal-notes-${notesId}\\?file=${file!.id}$`),
  );
  await expect(page.getByTestId("file-viewer")).toBeVisible();
});

test("an unknown folder id still says Folder not found", async ({ page }) => {
  await page.goto("/files/gone-fake-drive-999999");
  await expect(
    page.getByText("Folder not found").filter({ visible: true }),
  ).toBeVisible();
  await expect(page).toHaveURL(/\/files\/gone-fake-drive-999999$/);
});

test("Copy link in a folder uses the name-and-id address", async ({
  page,
  context,
  isMobile,
  browserName,
}) => {
  test.skip(
    !!isMobile || browserName !== "chromium",
    "clipboard reads are only granted on desktop Chromium",
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: WEB_URL,
  });
  const file = await fake.byName("take-1.txt");
  await page.goto(`/files/rehearsal-notes-${notesId}`);
  const trigger = page.getByRole("button", { name: "Actions for take-1.txt" });
  await trigger.click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByTestId("files-toast")).toHaveText("Link copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(
    `${WEB_URL}/files/rehearsal-notes-${notesId}?file=${file!.id}`,
  );
});

test("a song's file link opens the folder under its canonical address", async ({
  page,
}) => {
  // Song links know only the parent id, so they carry the fallback name.
  const file = await fake.byName("take-1.txt");
  await page.goto(`/files/folder-${notesId}?file=${file!.id}`);
  await expect(page).toHaveURL(
    new RegExp(`/files/rehearsal-notes-${notesId}\\?file=${file!.id}$`),
  );
  await expect(page.getByTestId("file-viewer")).toBeVisible();
  expect(rootId).not.toBe(notesId);
});
