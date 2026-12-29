import type { BandSeedResult } from "@greenroom/db";
import { SONGS, USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { BAND } from "./api-media-helpers.js";
import { seedGigMedia, type MediaSeed } from "./media-gallery-helpers.js";

test.use({ serviceWorkers: "block" });
// Every spec holds or fulfills a route to observe the tray mid-upload.
test.skip(
  ({ isMobile }) => isMobile,
  "WebKit does not reliably apply page.route",
);

let seed: BandSeedResult;
let m: MediaSeed;
let rootId: string;
let notesId: string;

const tray = (page: Page) =>
  page.getByTestId("upload-tray").filter({ visible: true });
const utile = (page: Page, name: string) =>
  page.locator(`[data-testid="upload-tile"][data-name="${name}"]:visible`);
const row = (page: Page, name: string) =>
  page.locator(`[data-testid="file-row"][data-name="${name}"]:visible`);

const textFile = (name: string, body = "hello") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(body),
});

async function pickFiles(page: Page, files: ReturnType<typeof textFile>[]) {
  const chooser = page.waitForEvent("filechooser");
  await page
    .getByRole("button", { name: "New", exact: true })
    .filter({ visible: true })
    .click();
  await page.getByTestId("fab-action-upload").filter({ visible: true }).click();
  await (await chooser).setFiles(files);
}

/** Holds chunk PUTs (optionally only for one file size) until released. */
async function holdChunks(page: Page, size?: number) {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  await page.route("**/bands/*/uploads/*", async (route) => {
    const req = route.request();
    const range = req.headers()["content-range"] ?? "";
    const held = size === undefined || range.endsWith(`/${size}`);
    if (req.method() === "PUT" && held) await open;
    await route.continue().catch(() => {});
  });
  return release;
}

/** Dismisses the finished uploads, which stay in the tray until then. */
async function dismissTray(page: Page) {
  await tray(page).getByTestId("upload-dismiss").click();
  await expect(tray(page)).toHaveCount(0);
}

async function songFileNames(songId: string) {
  const res = await m.ava.get(`/bands/${BAND}/songs/${songId}/files`);
  return ((await res.json()) as { name: string }[]).map((f) => f.name);
}

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png"] });
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  rootId = root.folder.id;
  notesId = (
    await m.fake.external({
      action: "folder",
      name: "Rehearsal Notes",
      parentId: rootId,
    })
  ).id;
});

test("uploads show as tray tiles with progress and stay until dismissed", async ({
  page,
}) => {
  await page.goto("/files");
  await expect(row(page, "Rehearsal Notes")).toBeVisible();
  const release = await holdChunks(page);
  await pickFiles(page, [textFile("one.txt"), textFile("two.txt", "two")]);
  await expect(utile(page, "one.txt")).toBeVisible();
  await expect(utile(page, "two.txt")).toBeVisible();
  // The tray lists these uploads, so the app-wide upload bar stays away.
  await expect(page.getByTestId("global-upload-indicator")).toHaveCount(0);
  await expect(tray(page).getByTestId("upload-folder")).toBeVisible();
  await expect(tray(page).getByTestId("upload-song-pick")).toBeVisible();
  release();
  await expect(row(page, "one.txt")).toBeVisible();
  await expect(row(page, "two.txt")).toBeVisible();
  await expect(utile(page, "one.txt")).toHaveAttribute("data-status", "done");
  await expect(utile(page, "two.txt")).toHaveAttribute("data-status", "done");
  await dismissTray(page);
});

test("a queued file can be renamed and lands with the new name", async ({
  page,
}) => {
  await page.goto("/files");
  const release = await holdChunks(page);
  await pickFiles(page, [textFile("draft.txt")]);
  await expect(utile(page, "draft.txt")).toBeVisible();
  await utile(page, "draft.txt").getByTestId("upload-name").click();
  await page.getByTestId("upload-name-input").fill("final.txt");
  await page.getByTestId("upload-name-input").press("Enter");
  await expect(utile(page, "final.txt")).toBeVisible();
  release();
  await expect(row(page, "final.txt")).toBeVisible();
  await expect(row(page, "draft.txt")).toHaveCount(0);
  expect(await m.fake.byName("final.txt")).toMatchObject({ parentId: rootId });
});

test("choosing a subfolder sends one upload there while the other stays", async ({
  page,
}) => {
  await page.goto("/files");
  const release = await holdChunks(page);
  await pickFiles(page, [textFile("stays.txt"), textFile("moves.txt", "m")]);
  await utile(page, "moves.txt").getByTestId("upload-open").click();
  await tray(page).getByTestId("upload-folder").click();
  await expect(
    page.getByRole("button", { name: "Upload to This folder" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Upload to Rehearsal Notes" }).click();
  await expect(utile(page, "moves.txt")).toHaveAttribute(
    "data-drive-folder",
    notesId,
  );
  await expect(page.getByRole("menu")).toHaveCount(0);
  release();
  await expect(row(page, "stays.txt")).toBeVisible();
  await expect(row(page, "moves.txt")).toHaveCount(0);
  expect(await m.fake.byName("stays.txt")).toMatchObject({ parentId: rootId });
  await expect
    .poll(async () => (await m.fake.byName("moves.txt"))?.parentId)
    .toBe(notesId);
});

test("choosing a song links the uploaded file to it", async ({ page }) => {
  await page.goto("/files");
  const release = await holdChunks(page);
  await pickFiles(page, [textFile("tabs.txt")]);
  await utile(page, "tabs.txt").getByTestId("upload-open").click();
  await tray(page).getByTestId("upload-song-pick").click();
  await page
    .getByTestId("song-pick-row")
    .filter({ hasText: SONGS.lowTide.title })
    .first()
    .click();
  await expect(
    utile(page, "tabs.txt").getByTestId("upload-song"),
  ).toBeVisible();
  release();
  await expect(row(page, "tabs.txt")).toContainText(SONGS.lowTide.title);
  await expect
    .poll(() => songFileNames(SONGS.lowTide.id))
    .toContain("tabs.txt");
});

test("a finished file can still be renamed and moved while others upload", async ({
  page,
}) => {
  await page.goto("/files");
  const slow = "still going after the other one";
  const release = await holdChunks(page, slow.length);
  await pickFiles(page, [textFile("done.txt"), textFile("slow.txt", slow)]);
  await expect(utile(page, "done.txt")).toHaveAttribute("data-status", "done");

  await utile(page, "done.txt").getByTestId("upload-name").click();
  await page.getByTestId("upload-name-input").fill("renamed.txt");
  await page.getByTestId("upload-name-input").press("Enter");
  await expect(row(page, "renamed.txt")).toBeVisible();

  await utile(page, "renamed.txt").getByTestId("upload-open").click();
  await tray(page).getByTestId("upload-folder").click();
  await page.getByRole("button", { name: "Upload to Rehearsal Notes" }).click();
  await expect(row(page, "renamed.txt")).toHaveCount(0);
  expect(await m.fake.byName("renamed.txt")).toMatchObject({
    parentId: notesId,
  });

  release();
  await expect(row(page, "slow.txt")).toBeVisible();
  await dismissTray(page);
});

test("a file that finished quickly can still get a folder and a song from the tray", async ({
  page,
}) => {
  await page.goto("/files");
  await pickFiles(page, [textFile("quick.txt")]);
  await expect(utile(page, "quick.txt")).toHaveAttribute("data-status", "done");
  await expect(row(page, "quick.txt")).toBeVisible();
  // Nothing is uploading any more, yet the tray is still there to act on.
  await expect(tray(page)).toBeVisible();

  await utile(page, "quick.txt").getByTestId("upload-open").click();
  await tray(page).getByTestId("upload-folder").click();
  await page.getByRole("button", { name: "Upload to Rehearsal Notes" }).click();
  await expect(utile(page, "quick.txt")).toHaveAttribute(
    "data-drive-folder",
    notesId,
  );
  await expect(row(page, "quick.txt")).toHaveCount(0);
  await expect
    .poll(async () => (await m.fake.byName("quick.txt"))?.parentId)
    .toBe(notesId);

  await utile(page, "quick.txt").getByTestId("upload-open").click();
  await tray(page).getByTestId("upload-song-pick").click();
  await page
    .getByTestId("song-pick-row")
    .filter({ hasText: SONGS.lowTide.title })
    .first()
    .click();
  await expect(
    utile(page, "quick.txt").getByTestId("upload-song"),
  ).toBeVisible();
  await expect
    .poll(() => songFileNames(SONGS.lowTide.id))
    .toContain("quick.txt");
  await expect(tray(page)).toBeVisible();
  await dismissTray(page);
});

test("files dropped on a folder row show in the tray", async ({ page }) => {
  await page.goto("/files");
  await expect(row(page, "Rehearsal Notes")).toBeVisible();
  const release = await holdChunks(page);
  const dataTransfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["drop"], "dropped.txt", { type: "text/plain" }));
    return dt;
  });
  await row(page, "Rehearsal Notes").dispatchEvent("drop", { dataTransfer });
  await expect(utile(page, "dropped.txt")).toBeVisible();
  release();
  await expect(utile(page, "dropped.txt")).toHaveAttribute(
    "data-status",
    "done",
  );
  await dismissTray(page);
  expect(await m.fake.byName("dropped.txt")).toMatchObject({
    parentId: notesId,
  });
});

test("the folder choice offers plain subfolders but no gig folders", async ({
  page,
}) => {
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  const gigsRoot = (
    root.items as { id: string; name: string; isGigsRoot: boolean }[]
  ).find((i) => i.isGigsRoot)!;
  await m.fake.external({
    action: "folder",
    name: "Flyers",
    parentId: gigsRoot.id,
  });
  await page.goto(`/files/${gigsRoot.id}`);
  await expect(row(page, m.gigTitle)).toBeVisible();
  await holdChunks(page);
  await pickFiles(page, [textFile("poster.txt")]);
  await expect(utile(page, "poster.txt")).toBeVisible();
  await tray(page).getByTestId("upload-folder").click();
  const choices = page.getByRole("button", { name: /^Upload to / });
  await expect(choices).toHaveCount(2);
  await expect(choices.nth(0)).toHaveAccessibleName("Upload to This folder");
  await expect(choices.nth(1)).toHaveAccessibleName("Upload to Flyers");
});

test("a failed upload shows an error and a retry that finishes it", async ({
  page,
}) => {
  await page.goto("/files");
  let fail = true;
  await page.route("**/bands/*/files/uploads", async (route) => {
    if (fail && route.request().method() === "POST") {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "boom" }),
      });
    } else {
      await route.continue().catch(() => {});
    }
  });
  await pickFiles(page, [textFile("flaky.txt")]);
  const t = utile(page, "flaky.txt");
  await expect(t).toHaveAttribute("data-status", "error");
  await expect(t.getByTestId("upload-error")).toContainText("Upload failed");
  fail = false;
  await t.getByTestId("upload-retry").click();
  await expect(row(page, "flaky.txt")).toBeVisible();
  await expect(t).toHaveAttribute("data-status", "done");
  await dismissTray(page);
});

test("cancel all stops queued uploads", async ({ page }) => {
  await page.goto("/files");
  await holdChunks(page);
  await pickFiles(page, [textFile("a.txt"), textFile("b.txt", "b")]);
  await expect(utile(page, "a.txt")).toBeVisible();
  await tray(page).getByTestId("upload-cancel-all").click();
  await page
    .getByRole("button", { name: "Cancel uploads", exact: true })
    .click();
  await expect(tray(page)).toHaveCount(0);
});

test("the tray does not slide in again when moving between folders", async ({
  page,
}) => {
  await page.goto("/files");
  const release = await holdChunks(page);
  await pickFiles(page, [textFile("stay.txt")]);
  await expect(utile(page, "stay.txt")).toBeVisible();
  await expect(tray(page)).toHaveClass(/slide-in-from-bottom/);
  // The same node surviving navigation means the entrance animation cannot replay.
  await tray(page).evaluate((el) => el.setAttribute("data-same-node", "1"));

  await page.getByRole("link", { name: "Open Rehearsal Notes" }).click();
  await expect(page).toHaveURL(new RegExp(`/files/(.+-)?${notesId}$`));
  await expect(utile(page, "stay.txt")).toBeVisible();
  await expect(tray(page)).toHaveAttribute("data-same-node", "1");

  await page.goBack();
  await expect(page).toHaveURL(/\/files$/);
  await expect(row(page, "Rehearsal Notes")).toBeVisible();
  await expect(utile(page, "stay.txt")).toBeVisible();
  await expect(tray(page)).toHaveAttribute("data-same-node", "1");

  release();
  await expect(utile(page, "stay.txt")).toHaveAttribute("data-status", "done");
  await dismissTray(page);
});
