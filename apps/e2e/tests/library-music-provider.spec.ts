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
  // The button sits above the Reference section, not inside it.
  const section = s.locator("section", {
    has: page.getByRole("heading", { name: "Reference" }),
  });
  await expect(section.getByTestId("music-provider-button")).toHaveCount(0);
  const buttonBox = (await button(page).boundingBox())!;
  const headingBox = (await section
    .getByRole("heading", { name: "Reference" })
    .boundingBox())!;
  expect(buttonBox.y + buttonBox.height).toBeLessThanOrEqual(headingBox.y);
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
  for (const p of ["spotify", "youtube-music", "apple-music"]) {
    await expect(menu.locator(`svg[data-provider-icon="${p}"]`)).toHaveCount(1);
  }
  const pick = menu.getByRole("menuitem", { name: "YouTube Music" });
  await expect(pick).toHaveAttribute("href", YT_MUSIC);
  await expect(pick).toHaveAttribute("target", "_blank");
  await pick.click();

  await expect(button(page)).toHaveAccessibleName("Open in YouTube Music");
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
  await expect(button(page)).toHaveAccessibleName("Open in YouTube Music");
});

test("the first-use picker opens every app from stored links, with no references", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Half Song", [
    { label: "Spotify", value: SPOTIFY },
  ]);
  // The backend already holds this track's other links from MusicLink.
  await testApi.seedMusicLink(SPOTIFY, {
    youtube_music: YT_MUSIC,
    apple_music: APPLE,
  });
  await openSong(page, "Half Song");
  await button(page).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem", { name: "Spotify" })).toHaveAttribute(
    "href",
    SPOTIFY,
  );
  await expect(
    menu.getByRole("menuitem", { name: "YouTube Music" }),
  ).toHaveAttribute("href", YT_MUSIC);
  await expect(
    menu.getByRole("menuitem", { name: "Apple Music" }),
  ).toHaveAttribute("href", APPLE);
  await expect(menu).not.toContainText("(no link)");
  const [row] = await db
    .select({ p: users.musicProvider })
    .from(users)
    .where(eq(users.id, USERS.ava.id));
  expect(row?.p ?? null).toBeNull();
});

test("a song with no links anywhere opens a provider search from its title", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Plain Song", [
    { label: "Chart", value: "https://charts.example.com/plain" },
  ]);
  await setProvider(db, "apple-music");
  await openSong(page, "Plain Song");
  await expect(sheet(page).getByTestId("reference-link")).toHaveCount(1);
  await expect(button(page)).toHaveAccessibleName("Open in Apple Music");
  await expect(button(page)).toHaveAttribute(
    "href",
    "https://music.apple.com/search?term=Plain%20Song",
  );
  await sheet(page)
    .getByRole("button", { name: "Open in another music app" })
    .click();
  const items = page.getByRole("menu").getByRole("menuitem");
  await expect(items).toHaveText([
    "Open in Spotify",
    "Open in YouTube Music",
    "Change default app",
  ]);
  await expect(items.nth(0)).toHaveAttribute(
    "href",
    "https://open.spotify.com/search/Plain%20Song",
  );
  await expect(items.nth(1)).toHaveAttribute(
    "href",
    "https://music.youtube.com/search?q=Plain%20Song",
  );
});

for (const [provider, label, href] of [
  ["spotify", "Spotify", SPOTIFY],
  ["youtube-music", "YouTube Music", YT_MUSIC],
  ["apple-music", "Apple Music", APPLE],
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
    await expect(button(page)).toHaveAccessibleName(`Open in ${label}`);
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
    "Change default app",
  ]);
  await expect(items.last()).toHaveAttribute("href", "/settings");
  const apple = items.filter({ hasText: "Apple Music" });
  await expect(apple).toHaveAttribute("href", APPLE);
  await expect(apple).toHaveAttribute("target", "_blank");
  await apple.click();
  await expect(page.getByRole("menu")).toHaveCount(0);

  // Opening another app once does not change the saved preference.
  await expect(button(page)).toHaveAccessibleName("Open in Spotify");
  const [row] = await db
    .select({ p: users.musicProvider })
    .from(users)
    .where(eq(users.id, USERS.ava.id));
  expect(row?.p).toBe("spotify");
});

test("the chosen provider opens the backend's stored link, not a reference row", async ({
  page,
  testApi,
  db,
}) => {
  await createSong(testApi, "Partial Song", [
    { label: "Spotify", value: SPOTIFY },
    { label: "YouTube Music", value: YT_MUSIC },
  ]);
  await testApi.seedMusicLink(SPOTIFY, { apple_music: APPLE });
  await setProvider(db, "apple-music");
  await openSong(page, "Partial Song");
  await expect(button(page)).toHaveAccessibleName("Open in Apple Music");
  await expect(button(page)).toHaveAttribute("href", APPLE);
  await expect(button(page)).toHaveAttribute("target", "_blank");
  await expect(sheet(page).getByTestId("reference-link")).toHaveCount(0);
});

for (const [provider, name] of [
  ["spotify", "Spotify"],
  ["youtube-music", "YouTube Music"],
  ["apple-music", "Apple Music"],
] as const) {
  test(`the button shows the ${name} icon once ${name} is chosen`, async ({
    page,
    testApi,
    db,
  }) => {
    await createSong(testApi, "Icon Song", ALL_LINKS);
    await setProvider(db, provider);
    await openSong(page, "Icon Song");
    const icons = button(page).locator("svg[data-provider-icon]");
    await expect(icons).toHaveCount(1);
    await expect(icons).toHaveAttribute("data-provider-icon", provider);
  });
}

test("the button has a neutral icon until a provider is chosen", async ({
  page,
  testApi,
}) => {
  await createSong(testApi, "Neutral Song", ALL_LINKS);
  await openSong(page, "Neutral Song");
  await expect(button(page)).toHaveText("Open in music app");
  await expect(button(page).locator("svg")).toHaveCount(1);
  await expect(button(page).locator("svg[data-provider-icon]")).toHaveCount(0);
});

test("a song with only a stored Spotify track id still gets the button", async ({
  page,
  db,
}) => {
  await setProvider(db, "spotify");
  await openSong(page, "Skyline Drive");
  await expect(button(page)).toHaveAccessibleName("Open in Spotify");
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
