import { bands, USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import {
  apiAs,
  cards,
  fabAction,
  openLibrary,
  sheet,
} from "./library-helpers.js";

const UG_TAB = "https://tabs.ultimate-guitar.com/tab/fake/wonderwall-chords-3";
const SPOTIFY = "https://open.spotify.com/track/flagged";
const AVA = USERS.ava.email;

test.setTimeout(60_000);

async function openSong(page: Page, title: string) {
  await openLibrary(page);
  await cards(page).filter({ hasText: title }).click();
  await expect(sheet(page).getByTestId("song-view")).toBeVisible();
}

test("with the flag off the library offers no lookup and shows no errors", async ({
  page,
  testApi,
  loginAs,
  db,
}) => {
  const seed = await testApi.seed("band");
  await loginAs(AVA);
  const api = await apiAs(testApi, AVA);
  const bandId = seed.bands.nightOwls.id;
  const song = async (title: string, references: object[] = []) => {
    const res = await api.post(`/bands/${bandId}/songs`, {
      data: { title, artist: "Fake Band", references },
    });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()).id as string;
  };
  const imported = await song("Wonderwall");
  const res = await api.post(
    `/bands/${bandId}/chords/songs/${imported}/import`,
    { data: { url: UG_TAB } },
  );
  expect(res.status(), await res.text()).toBe(200);
  const bare = await song("Yellow", [
    { label: "Ultimate Guitar", value: UG_TAB },
    { label: "Spotify", value: SPOTIFY },
  ]);
  await db
    .update(bands)
    .set({ thirdPartyLookups: false })
    .where(eq(bands.id, bandId));
  const ugBefore = await testApi.ugCalls();

  // A saved sheet keeps its reader and editor; nothing fetches a new one.
  await openSong(page, "Wonderwall");
  await expect(sheet(page).getByTestId("song-chords-button")).toBeVisible();
  await sheet(page).getByTestId("song-chords-menu").click();
  await expect(page.getByTestId("song-chords-edit")).toBeEnabled();
  await expect(page.getByTestId("song-chords-refresh")).toHaveCount(0);
  await expect(page.getByTestId("song-chords-versions")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await openSong(page, "Yellow");
  await expect(sheet(page).getByTestId("song-chords-add")).toBeVisible();
  await expect(sheet(page).getByTestId("song-tabs")).toHaveCount(0);
  await sheet(page).getByTestId("music-provider-button").click();
  await expect(
    page.getByRole("menuitem", { name: "YouTube Music" }),
  ).toHaveAttribute(
    "href",
    "https://music.youtube.com/search?q=Yellow%20Fake%20Band",
  );
  await page.keyboard.press("Escape");
  await expect(sheet(page).getByTestId("song-chords-error")).toHaveCount(0);
  await sheet(page).getByTestId("song-chords-add").click();
  await expect(page).toHaveURL(new RegExp(`/songs/${bare}/chords/edit$`));

  await openLibrary(page);
  await fabAction(page, "add-song");
  await sheet(page)
    .getByRole("textbox", { name: "Song link or search" })
    .fill("Wonderwall");
  await sheet(page).getByRole("button", { name: "Enter manually" }).click();
  await expect(sheet(page).getByLabel("Title")).toHaveValue("Wonderwall");
  await expect(
    sheet(page).getByTestId("reference-chip-ultimate-guitar"),
  ).toHaveCount(0);

  expect(await testApi.ugCalls()).toEqual(ugBefore);
  expect(await testApi.songsterrCalls()).toEqual({
    searches: [],
    refreshes: 0,
  });
  expect((await testApi.suggestionCalls()).musiclink).toEqual([]);
});
