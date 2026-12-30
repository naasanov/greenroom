import { SONGS, USERS, type BandSeedResult } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { WEB_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import { BAND } from "./api-media-helpers.js";
import {
  openGallery,
  seedGigMedia,
  tile,
  type MediaSeed,
} from "./media-gallery-helpers.js";

test.use({ serviceWorkers: "block" });

let seed: BandSeedResult;
let m: MediaSeed;
let mediaIds: Record<string, string>;

const trigger = (page: Page, name: string) =>
  page.getByRole("button", { name: `Actions for ${name}` });

async function openMenu(page: Page, name: string) {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await trigger(page, name).click();
  await expect(page.getByRole("menu")).toBeVisible();
}

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png", "u2.png"] });
  const media = await (
    await m.ava.get(`/bands/${BAND}/gigs/${m.gigId}/media`)
  ).json();
  mediaIds = Object.fromEntries(
    media.unsorted.map((i: { id: string; name: string }) => [i.name, i.id]),
  );
});

test("the tile menu lists the media actions in Files order", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await expect(tile(page, "u1.png")).toBeVisible();
  await openMenu(page, "u1.png");
  await expect(page.getByRole("menuitem")).toHaveText([
    "Open",
    "Rename",
    "Download",
    "Copy link",
    "Link to song",
    "Move to trash",
  ]);
});

test("Open shows the viewer and leaves the tile tap unchanged", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await openMenu(page, "u2.png");
  await page.getByRole("menuitem", { name: "Open" }).click();
  await expect(page.getByTestId("viewer-name")).toHaveText("u2.png");
  await page.getByRole("button", { name: "Close viewer" }).click();
  await expect(page.getByTestId("media-viewer")).toHaveCount(0);
  await tile(page, "u1.png").getByTestId("media-open").click();
  await expect(page.getByTestId("viewer-name")).toHaveText("u1.png");
});

test("right-click opens the menu", async ({ page, isMobile }) => {
  test.skip(isMobile, "Right-click is a desktop gesture");
  await openGallery(page, m.gigId);
  await tile(page, "u1.png").getByTestId("media-open").click({
    button: "right",
  });
  await expect(page.getByRole("menu")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  await expect(page.getByTestId("media-viewer")).toHaveCount(0);
});

test("Copy link copies the deep link to the item", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "clipboard read is Chromium only");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openGallery(page, m.gigId);
  await openMenu(page, "u1.png");
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByTestId("files-toast")).toHaveText("Link copied");
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${WEB_URL}/gigs/${m.gigId}/media?file=${mediaIds["u1.png"]}`,
  );
});

test("Rename edits the name in place", async ({ page }) => {
  await openGallery(page, m.gigId);
  await openMenu(page, "u1.png");
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const input = page.getByTestId("media-name-input");
  await expect(input).toBeFocused();
  await input.fill("renamed.png");
  await input.press("Enter");
  await expect(tile(page, "renamed.png")).toBeVisible();
  await expect(tile(page, "u1.png")).toHaveCount(0);
});

test("Download starts a browser download", async ({ page, browserName }) => {
  test.skip(
    browserName !== "chromium",
    "Playwright WebKit emits no download event for attachment navigations",
  );
  await openGallery(page, m.gigId);
  await openMenu(page, "u1.png");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("u1.png");
});

test("Link to song links the item", async ({ page }) => {
  await openGallery(page, m.gigId);
  await openMenu(page, "u1.png");
  await page.getByRole("menuitem", { name: "Link to song" }).click();
  const row = page.getByTestId("song-pick-row").first();
  await expect(row).toHaveAccessibleName(SONGS.skyline.title);
  await row.click();
  // Linking renames an uncustomized item to the song title once the server answers.
  await expect(
    tile(page, `${SONGS.skyline.title}.png`).getByTestId("media-song"),
  ).toHaveText(SONGS.skyline.title);
  await expect
    .poll(async () => {
      const state = await (
        await m.ava.get(`/bands/${BAND}/gigs/${m.gigId}/media`)
      ).json();
      return state.unsorted.find(
        (i: { id: string }) => i.id === mediaIds["u1.png"],
      )?.songId;
    })
    .toBe(SONGS.skyline.id);
});

test("Move to trash confirms and trashes the item", async ({ page }) => {
  await openGallery(page, m.gigId);
  await openMenu(page, "u1.png");
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "Move 1 item to Google Drive trash?",
  );
  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(tile(page, "u1.png")).toHaveCount(0);
  await expect
    .poll(async () => (await m.fake.byName("u1.png"))?.trashed)
    .toBe(true);
});

test("select mode hides the menu and taps still select", async ({ page }) => {
  await openGallery(page, m.gigId);
  await expect(trigger(page, "u1.png")).toBeVisible();
  await page.getByTestId("select-fab").click();
  await expect(trigger(page, "u1.png")).toHaveCount(0);
  await tile(page, "u1.png").getByTestId("media-open").click();
  await expect(tile(page, "u1.png")).toHaveAttribute("data-selected", "true");
  await expect(page.getByRole("menu")).toHaveCount(0);
});
