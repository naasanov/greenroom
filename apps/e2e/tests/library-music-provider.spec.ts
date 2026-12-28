import { BANDS, USERS, users, type Database } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import { apiAs, cards, openLibrary, sheet } from "./library-helpers.js";

const base = `/bands/${BANDS.nightOwls.id}/songs`;
const SPOTIFY = "https://open.spotify.com/track/provider1";
const YT_MUSIC = "https://music.youtube.com/watch?v=provider1";
const APPLE = "https://music.apple.com/us/song/provider1";

const button = (page: Page) => sheet(page).getByTestId("music-provider-button");

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
});

async function createSong(
  testApi: Parameters<typeof apiAs>[0],
  title: string,
  references: { label: string; value: string }[],
) {
  const api = await apiAs(testApi, USERS.ava.email);
  const res = await api.post(base, { data: { title, references } });
  expect(res.ok()).toBe(true);
}

const ALL_LINKS = [
  { label: "Chart", value: "https://charts.example.com/provider" },
  { label: "Spotify", value: SPOTIFY },
  { label: "YouTube Music", value: YT_MUSIC },
  { label: "Apple Music", value: APPLE },
];

async function openSong(page: Page, title: string) {
  await openLibrary(page);
  await cards(page).filter({ hasText: title }).click();
}

async function setProvider(db: Database, musicProvider: string | null) {
  await db
    .update(users)
    .set({ musicProvider })
    .where(eq(users.id, USERS.ava.id));
}

test("provider links leave the references list and become one button", async ({
  page,
  testApi,
}) => {
  await createSong(testApi, "Provider Song", ALL_LINKS);
  await openSong(page, "Provider Song");
  const s = sheet(page);
  await expect(button(page)).toHaveText("Open in music app");
  await expect(s.getByTestId("reference-link")).toHaveCount(1);
  await expect(s.getByTestId("reference-link")).toContainText("Chart");
  await expect(s.getByText("open.spotify.com")).toHaveCount(0);
  await expect
    .poll(() => s.getByTestId("reference-link").allTextContents())
    .toEqual([expect.stringContaining("Chart")]);

  // The rows still exist for editing.
  await s.getByRole("button", { name: "Change references" }).click();
  await expect(s.getByLabel("Reference value")).toHaveCount(4);
  await expect(s.getByLabel("Reference value").nth(1)).toHaveValue(SPOTIFY);
});

test("the first tap asks for a music app, saves it, and opens the link", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Picker Song", ALL_LINKS);
  await openSong(page, "Picker Song");
  await button(page).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Spotify",
    "YouTube Music",
    "Apple Music",
  ]);
  const pick = menu.getByRole("menuitem", { name: "YouTube Music" });
  await expect(pick).toHaveAttribute("href", YT_MUSIC);
  await expect(pick).toHaveAttribute("target", "_blank");
  await pick.click();

  await expect(button(page)).toHaveText("Open in YouTube Music");
  await expect(button(page)).toHaveAttribute("href", YT_MUSIC);
  await expect(button(page)).toHaveAttribute("target", "_blank");
  await expect
    .poll(async () => {
      const [row] = await db
        .select({ p: users.musicProvider })
        .from(users)
        .where(eq(users.id, USERS.ava.id));
      return row?.p;
    })
    .toBe("youtube-music");

  // The saved choice applies to the next song and survives a reload.
  await page.reload();
  await expect(button(page)).toHaveText("Open in YouTube Music");
});

test("the first-use picker disables apps the song has no link for", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Half Song", [
    { label: "Spotify", value: SPOTIFY },
  ]);
  await openSong(page, "Half Song");
  await button(page).click();
  const none = page
    .getByRole("menu")
    .getByRole("menuitem", { name: "Apple Music (no link)" });
  await expect(none).toHaveAttribute("aria-disabled", "true");
  await expect(none).not.toHaveAttribute("href", /.*/);
  await expect(
    page.getByRole("menu").getByRole("menuitem", { name: "Spotify" }),
  ).toHaveAttribute("href", SPOTIFY);
  const [row] = await db
    .select({ p: users.musicProvider })
    .from(users)
    .where(eq(users.id, USERS.ava.id));
  expect(row?.p ?? null).toBeNull();
});

for (const [provider, label, href] of [
  ["spotify", "Open in Spotify", SPOTIFY],
  ["youtube-music", "Open in YouTube Music", YT_MUSIC],
  ["apple-music", "Open in Apple Music", APPLE],
] as const) {
  test(`the button is labelled and linked for ${provider}`, async ({
    page,
    testApi,
    db,
  }) => {
    await createSong(testApi, "Label Song", ALL_LINKS);
    await setProvider(db, provider);
    await openSong(page, "Label Song");
    await expect(button(page)).toHaveText(label);
    await expect(button(page)).toHaveAttribute("href", href);
    await expect(button(page)).toHaveAttribute("target", "_blank");
  });
}

test("the menu opens the same song in another provider", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Menu Song", ALL_LINKS);
  await setProvider(db, "spotify");
  await openSong(page, "Menu Song");
  await sheet(page)
    .getByRole("button", { name: "Open in another music app" })
    .click();
  const items = page.getByRole("menu").getByRole("menuitem");
  await expect(items).toHaveText([
    "Open in YouTube Music",
    "Open in Apple Music",
  ]);
  const apple = items.filter({ hasText: "Apple Music" });
  await expect(apple).toHaveAttribute("href", APPLE);
  await expect(apple).toHaveAttribute("target", "_blank");
  await apple.click();
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Opening another app once does not change the saved preference.
  await expect(button(page)).toHaveText("Open in Spotify");
  const [row] = await db
    .select({ p: users.musicProvider })
    .from(users)
    .where(eq(users.id, USERS.ava.id));
  expect(row?.p).toBe("spotify");
});

test("a song without the chosen provider's link lists the ones it has", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Partial Song", [
    { label: "Spotify", value: SPOTIFY },
    { label: "YouTube Music", value: YT_MUSIC },
  ]);
  await setProvider(db, "apple-music");
  await openSong(page, "Partial Song");
  await expect(button(page)).toHaveText("Open in Apple Music");
  await expect(button(page)).not.toHaveAttribute("href", /.*/);
  await button(page).click();
  const menu = page.getByRole("menu");
  await expect(menu).toContainText("No Apple Music link");
  await expect(menu).toContainText("Spotify, YouTube Music");
  await expect(menu.getByRole("menuitem")).toHaveText([
    "Open in Spotify",
    "Open in YouTube Music",
  ]);
  await expect(
    menu.getByRole("menuitem", { name: "Open in Spotify" }),
  ).toHaveAttribute("href", SPOTIFY);
});

test("a song with no provider links shows no button", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Plain Song", [
    { label: "Chart", value: "https://charts.example.com/plain" },
  ]);
  await setProvider(db, "spotify");
  await openSong(page, "Plain Song");
  await expect(sheet(page).getByTestId("reference-link")).toHaveCount(1);
  await expect(button(page)).toHaveCount(0);
});

test("a song with only a stored Spotify track id still gets the button", async ({
  page,
  db,
}) => {
  await setProvider(db, "spotify");
  await openSong(page, "Skyline Drive");
  await expect(button(page)).toHaveText("Open in Spotify");
  await expect(button(page)).toHaveAttribute(
    "href",
    "https://open.spotify.com/track/spotify-track-skyline",
  );
  await expect(sheet(page).getByTestId("reference-link")).toHaveCount(2);
});

test("settings changes the music app and can clear it", async ({
  page,
  db,
}) => {
  await page.goto("/settings");
  const group = page.getByRole("radiogroup", {
    name: "Where do you listen to music?",
  });
  await expect(
    group.getByRole("radio", { name: "Ask me when I open a song" }),
  ).toBeChecked();
  await group.getByRole("radio", { name: "Apple Music" }).click();
  await expect(group.getByRole("radio", { name: "Apple Music" })).toBeChecked();
  await expect(page.getByTestId("settings-music-provider")).toContainText(
    "Saved",
  );
  await expect
    .poll(async () => {
      const [row] = await db
        .select({ p: users.musicProvider })
        .from(users)
        .where(eq(users.id, USERS.ava.id));
      return row?.p;
    })
    .toBe("apple-music");

  await page.reload();
  await expect(group.getByRole("radio", { name: "Apple Music" })).toBeChecked();
  await group.getByRole("radio", { name: "Ask me when I open a song" }).click();
  await expect
    .poll(async () => {
      const [row] = await db
        .select({ p: users.musicProvider })
        .from(users)
        .where(eq(users.id, USERS.ava.id));
      return row?.p ?? null;
    })
    .toBeNull();
});
