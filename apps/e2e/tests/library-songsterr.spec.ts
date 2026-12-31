import type { Page } from "@playwright/test";
import { USERS } from "@greenroom/db";
import type { BandSeedResult } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import { apiAs, cards, openLibrary, sheet } from "./library-helpers.js";

const AVA = USERS.ava.email;
let seed: BandSeedResult;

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

test("a song shows its Songsterr versions with badges, opening in a new tab", async ({
  page,
  testApi,
}) => {
  await addSong(testApi, "Wonderwall");
  await openSong(page, "Wonderwall");

  const links = sheet(page).getByTestId("song-tab-link");
  await expect(links).toHaveCount(3);
  await expect(links.first()).toContainText("Guitar");
  await expect(links.first()).toContainText("Bass");
  await expect(links.nth(1)).toContainText("Wonderwall (Bass Cover)");
  await expect(links.nth(1)).not.toContainText("Guitar");
  await expect(links.first()).toHaveAttribute(
    "href",
    "https://www.songsterr.com/a/wsa/fake-tab-s13",
  );
  await expect(links.first()).toHaveAttribute("target", "_blank");
  await expect(links.first()).toHaveAttribute("rel", "noopener noreferrer");
  await links.first().scrollIntoViewIfNeeded();
  await page.screenshot({
    path: `test-results/songsterr-${test.info().project.name}.png`,
  });
  throw new Error("temporary: upload the screenshot");
});

test("a slow lookup does not hold back the song", async ({ page, testApi }) => {
  await addSong(testApi, "Wonderwall");
  await testApi.setSongsterr({ searchDelayMs: 4000 });
  await openSong(page, "Wonderwall");
  await expect(
    sheet(page)
      .getByTestId("used-in")
      .or(sheet(page).getByText("Not in any setlist yet.")),
  ).toBeVisible();
  await expect(sheet(page).getByTestId("song-tabs")).toHaveCount(0);
  await expect(sheet(page).getByTestId("song-tab-link")).toHaveCount(3, {
    timeout: 10_000,
  });
});

test("a failed lookup shows nothing", async ({ page, testApi }) => {
  await addSong(testApi, "Wonderwall");
  await testApi.setSongsterr({ mode: "failing" });
  const answered = page.waitForResponse((r) => r.url().endsWith("/songsterr"));
  await openSong(page, "Wonderwall");
  expect(await (await answered).json()).toEqual({ versions: [] });
  await expect(sheet(page).getByTestId("song-tabs")).toHaveCount(0);
});
