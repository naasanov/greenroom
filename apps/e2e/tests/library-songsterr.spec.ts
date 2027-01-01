import type { Page } from "@playwright/test";
import { USERS } from "@greenroom/db";
import type { BandSeedResult } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import { apiAs, cards, openLibrary, sheet } from "./library-helpers.js";

const AVA = USERS.ava.email;
const TAB = (n: number) => `https://www.songsterr.com/a/wsa/fake-tab-s${n}`;
const PASTED = "https://www.songsterr.com/a/wsa/our-own-bass-tab-s99";
let seed: BandSeedResult;

test.setTimeout(60_000);

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(AVA);
});

async function addSong(testApi: TestApi, title: string) {
  const api = await apiAs(testApi, AVA);
  const res = await api.post(`/bands/${seed.bands.nightOwls.id}/songs`, {
    data: { title, artist: "Fake Band" },
  });
  expect(res.status(), await res.text()).toBe(201);
}

async function openSong(page: Page, title: string) {
  await openLibrary(page);
  await cards(page).filter({ hasText: title }).click();
  await expect(sheet(page).getByTestId("song-view")).toBeVisible();
}

const button = (page: Page) => sheet(page).getByTestId("song-tab-link");
const versions = (page: Page) => page.getByTestId("song-tabs-version");

async function openVersions(page: Page) {
  await sheet(page).getByTestId("song-tabs-menu").click();
  await page.getByTestId("song-tabs-versions").click();
  await expect(versions(page)).toHaveCount(4);
  // The whole list is on screen, on a phone too.
  for (const item of await versions(page).all()) {
    await expect(item).toBeInViewport({ ratio: 0.99 });
  }
}

async function paste(page: Page, url: string) {
  await sheet(page).getByTestId("song-tabs-paste").fill(url);
  await sheet(page).getByTestId("song-tabs-paste-save").click();
}

test("one button opens the best match; a picked version is shared with the band", async ({
  page,
  testApi,
  loginAs,
}) => {
  await addSong(testApi, "Wonderwall");
  await openSong(page, "Wonderwall");
  await expect(button(page)).toHaveAttribute("href", TAB(13));
  await expect(button(page)).toHaveAttribute("target", "_blank");
  await expect(button(page)).toHaveAttribute("rel", "noopener noreferrer");
  await expect(button(page)).toHaveAccessibleName("Songsterr");
  // The embedded icon decodes.
  await expect
    .poll(() =>
      button(page)
        .locator("img[data-songsterr-icon]")
        .evaluate((img: HTMLImageElement) => img.naturalWidth),
    )
    .toBe(64);

  await openVersions(page);
  await expect(versions(page).first()).toContainText("Guitar");
  await expect(versions(page).first()).toContainText("Bass");
  await expect(versions(page).first()).toContainText("(current)");
  await versions(page).filter({ hasText: "Fingerstyle" }).click();
  await expect(button(page)).toHaveAttribute("href", TAB(11));

  await loginAs(USERS.ben.email);
  await openSong(page, "Wonderwall");
  await expect(button(page)).toHaveAttribute("href", TAB(11));
});

test("pasting refuses bad links, and replacing a pasted link asks first", async ({
  page,
  testApi,
}) => {
  await addSong(testApi, "Wonderwall");
  await openSong(page, "Wonderwall");
  await sheet(page).getByTestId("song-tabs-menu").click();
  await page.getByTestId("song-tabs-edit").click();
  await paste(page, "https://evil.example/a/wsa/x-tab-s1");
  await expect(sheet(page).getByRole("alert")).toContainText(
    "doesn't look like a Songsterr tab link",
  );
  await paste(page, PASTED);
  await expect(button(page)).toHaveAttribute("href", PASTED);
  await expect(sheet(page).getByTestId("song-tabs-paste")).toHaveCount(0);

  await openVersions(page);
  await versions(page).filter({ hasText: "Fingerstyle" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Replace custom link?");
  await dialog.getByRole("button", { name: "Replace" }).click();
  await expect(button(page)).toHaveAttribute("href", TAB(11));

  await openVersions(page);
  await versions(page).filter({ hasText: "Bass Cover" }).click();
  await expect(button(page)).toHaveAttribute("href", TAB(14));
  await expect(page.getByRole("alertdialog")).toHaveCount(0);
});

test("with no match a tab link can be added", async ({ page, testApi }) => {
  await addSong(testApi, "Nothing Here");
  await openSong(page, "Nothing Here");
  await expect(button(page)).toHaveCount(0);
  await sheet(page).getByTestId("song-tabs-add").click();
  await paste(page, PASTED);
  await expect(button(page)).toHaveAttribute("href", PASTED);
});

test("a slow lookup does not hold back the song", async ({ page, testApi }) => {
  await addSong(testApi, "Wonderwall");
  await testApi.setSongsterr({ searchDelayMs: 4000 });
  await openSong(page, "Wonderwall");
  await expect(sheet(page).getByText("Not in any setlist yet.")).toBeVisible();
  await expect(sheet(page).getByTestId("song-tabs")).toHaveCount(0);
  // A placeholder holds the row, so the music app row does not move.
  const music = sheet(page).getByTestId("music-provider-button");
  await expect(sheet(page).getByTestId("song-row-pending")).toHaveCount(1);
  const before = (await music.boundingBox())!;
  await expect(button(page)).toBeVisible({ timeout: 10_000 });
  expect((await music.boundingBox())!.y).toBeCloseTo(before.y, 0);
});

test("without settings and without a saved link nothing shows", async ({
  page,
  testApi,
}) => {
  await addSong(testApi, "Wonderwall");
  await testApi.setSongsterr({ refreshToken: "" });
  const answered = page.waitForResponse((r) => r.url().endsWith("/songsterr"));
  await openSong(page, "Wonderwall");
  expect(await (await answered).json()).toMatchObject({ current: null });
  await expect(sheet(page).getByTestId("song-tabs")).toHaveCount(0);
});
