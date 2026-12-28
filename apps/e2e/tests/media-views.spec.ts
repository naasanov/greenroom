import { SONGS, USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import * as g from "./media-gallery-helpers.js";

test.use({ serviceWorkers: "block" });

let m: g.MediaSeed;

test.beforeEach(async ({ testApi, loginAs, page }) => {
  const seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await g.seedGigMedia(testApi, seed, {
    unsorted: ["u1.png", "clip.mp4"],
    folders: { Stage: ["s1.png"] },
  });
  await g.openGallery(page, m.gigId);
});

async function show(page: Page, view: string) {
  await page.getByTestId("media-view-switch").click();
  await page.getByRole("menuitemradio", { name: view }).click();
  // A switcher press during the menu's exit animation does not reopen it.
  await expect(page.getByRole("menu")).toHaveCount(0);
}

// An exiting drawer is still mounted and hands focus back when it unmounts,
// so the next press waits for it to leave.
const drawerGone = (page: Page, name: string) =>
  expect(page.getByRole("dialog", { name })).toHaveCount(0);

const names = (page: Page, testId: string, attr: string) =>
  page
    .getByTestId(testId)
    .evaluateAll((els, a) => els.map((e) => e.getAttribute(a)), attr);

test("the view switch reads as a group-by and fits a phone-width screen", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  const sw = page.getByTestId("media-view-switch");
  await expect(sw).toContainText("Group:");
  await expect(sw).toContainText("Folders");
  const box = await sw.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(380);
});

test("grouped views flatten folders and keep item actions", async ({
  page,
}) => {
  const sections = () => names(page, "media-section", "data-section");
  await expect.poll(sections).toEqual(["Unsorted", "Stage"]);

  await show(page, "File type");
  await expect.poll(sections).toEqual(["Video", "Images"]);
  await expect(page.getByTestId("media-tile")).toHaveCount(3);
  const onScreen = await names(page, "media-tile", "data-name");
  expect([...onScreen].sort()).toEqual(["clip.mp4", "s1.png", "u1.png"]);
  await g.tile(page, onScreen[0]!).getByTestId("media-open").click();
  for (const [i, name] of onScreen.entries()) {
    await expect(page.getByTestId("viewer-name")).toHaveText(name!);
    if (i < 2) await page.keyboard.press("ArrowRight");
  }
  await page.getByRole("button", { name: "Close viewer" }).click();
  await expect(page.getByTestId("media-viewer")).toHaveCount(0);

  await show(page, "Song");
  await page.getByTestId("select-fab").click();
  await page.getByTestId("header-select-all").click();
  await expect(page.getByTestId("selection-count")).toHaveText("3");
  await expect(g.barButton(page, "Download")).toBeVisible();
  await expect(g.barButton(page, "Delete")).toBeVisible();
  await expect(g.barButton(page, "Move to folder")).toHaveCount(0);
  await expect(page.getByTestId("move-here")).toHaveCount(0);
  await g.barButton(page, "Deselect all").click();
  await g.tile(page, "u1.png").getByTestId("media-open").click();
  await g.barButton(page, "Link to song").click();
  const rows = page.getByTestId("song-pick-row");
  await rows.filter({ hasText: SONGS.lowTide.title }).click();
  await drawerGone(page, "Link to song");
  await expect.poll(sections).toEqual([SONGS.lowTide.title, "No linked song"]);

  await show(page, "Date added");
  await expect(page.getByText("not the day it was shot")).toBeVisible();
  await expect(page.getByTestId("media-section").first()).toHaveAttribute(
    "data-section",
    /^Added /,
  );
  await page.getByRole("button", { name: "Add media" }).click();
  await expect(page.getByTestId("fab-action-upload")).toBeVisible();
  await expect(page.getByTestId("fab-action-new-folder")).toHaveCount(0);
});

test("uploads in progress stay visible in grouped views", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "page.route cannot hold uploads on mobile WebKit");
  let release!: () => void;
  const held = new Promise<void>((r) => (release = r));
  await page.route("**/bands/*/uploads/*", async (route) => {
    if (route.request().method() === "PUT") await held;
    await route.continue().catch(() => {});
  });
  await page.getByTestId("media-file-input").setInputFiles({
    name: "new.png",
    mimeType: "image/png",
    buffer: Buffer.from("new"),
  });
  await show(page, "File type");
  await expect(page.getByTestId("upload-tile")).toBeVisible();
  await expect(page.getByTestId("upload-folder")).toBeHidden();
  await show(page, "Folders");
  await page.getByTestId("upload-folder").click();
  await page.getByRole("button", { name: "Move to Stage" }).click();
  await drawerGone(page, "Move to folder");
  await show(page, "Song");
  await expect(
    g.section(page, "Uploading").getByTestId("upload-tile"),
  ).toBeVisible();
  release();
  await expect(g.tile(page, "new.png")).toBeVisible();
  await expect(g.section(page, "Uploading")).toHaveCount(0);
});
