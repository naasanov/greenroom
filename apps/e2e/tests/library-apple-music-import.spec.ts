import { USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import {
  CATALOG_LINK,
  LIBRARY_LINK,
  addPlaylists,
} from "./apple-music-import-helpers.js";
import { cards, fabAction, openLibrary, sheet } from "./library-helpers.js";

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Import playlist" });
const linkInput = (page: Page) =>
  dialog(page).getByRole("textbox", { name: "Playlist link" });
const importButton = (page: Page) =>
  dialog(page).getByRole("button", { name: "Import", exact: true });
const connectButton = (page: Page) =>
  dialog(page).getByTestId("import-apple-music-connect");

async function openImport(page: Page) {
  await openLibrary(page);
  await fabAction(page, "import-playlist");
}

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await addPlaylists(testApi);
  await loginAs(USERS.ava.email);
});

test("connect in the dialog, pick a playlist and import it", async ({
  page,
}) => {
  await openImport(page);
  await expect(dialog(page)).toContainText(
    "Paste a Spotify or Apple Music playlist link, or pick one from your Apple Music library.",
  );
  await connectButton(page).click();
  const playlist = dialog(page).getByRole("button", { name: "Gig Set" });
  await playlist.click();
  await expect(playlist).toHaveAttribute("aria-pressed", "true");
  await expect(dialog(page).getByTestId("import-check")).toHaveText(
    'Valid to import: "Gig Set" (3 songs)',
  );
  await importButton(page).click();
  await expect(dialog(page).getByTestId("import-summary")).toHaveText(
    "2 added, 1 already in library",
  );
  await dialog(page).getByRole("button", { name: "Done" }).click();
  await expect(cards(page).filter({ hasText: "Neon Harbor" })).toHaveCount(1);
  await expect(cards(page).filter({ hasText: "Garage Demo" })).toHaveCount(1);
  await expect(cards(page)).toHaveCount(10);
});

test("a pasted public link imports with neither service connected", async ({
  page,
}) => {
  await openImport(page);
  await linkInput(page).fill(CATALOG_LINK);
  await expect(dialog(page).getByTestId("import-check")).toHaveText(
    'Valid to import: "Covers" (1 song)',
  );
  await importButton(page).click();
  await expect(dialog(page).getByTestId("import-summary")).toHaveText(
    "1 added",
  );
});

test("a pasted library link is checked again after connecting", async ({
  page,
}) => {
  await openImport(page);
  await linkInput(page).fill(LIBRARY_LINK);
  await expect(dialog(page).getByTestId("import-check")).toHaveText(
    "Connect Apple Music to import this playlist.",
  );
  await expect(importButton(page)).toBeDisabled();
  await connectButton(page).click();
  await expect(dialog(page).getByTestId("import-check")).toHaveText(
    'Valid to import: "Gig Set" (3 songs)',
  );
  await expect(importButton(page)).toBeEnabled();
});

test("a Spotify link without Spotify connected still asks to connect it", async ({
  page,
}) => {
  await openImport(page);
  await linkInput(page).fill(
    "https://open.spotify.com/playlist/fakePlaylistPublic",
  );
  await expect(dialog(page).getByTestId("import-connect")).toContainText(
    "Connect Spotify to import playlists",
  );
  await expect(connectButton(page)).toBeVisible();
  await linkInput(page).fill(CATALOG_LINK);
  await expect(dialog(page).getByTestId("import-check")).toContainText(
    "Covers",
  );
  await expect(dialog(page).getByTestId("import-connect")).toHaveCount(0);
});

test("a subscription that lapses before Import is named", async ({
  page,
  testApi,
}) => {
  await openImport(page);
  await connectButton(page).click();
  await dialog(page).getByRole("button", { name: "Gig Set" }).click();
  await expect(importButton(page)).toBeEnabled();
  await testApi.setAppleMusicWriteFailure("no-subscription");
  await importButton(page).click();
  await expect(dialog(page).getByTestId("import-error")).toHaveText(
    "Reading your playlists needs an active Apple Music subscription.",
  );
});

test("an Apple Music link that names no playlist is invalid", async ({
  page,
}) => {
  await openImport(page);
  await linkInput(page).fill("https://music.apple.com/us/album/x/9");
  await expect(dialog(page).getByTestId("import-check")).toHaveText(
    "Invalid link. Paste a link to an Apple Music playlist.",
  );
  await expect(importButton(page)).toBeDisabled();
});

test("a playlist link typed into Add song opens the import", async ({
  page,
}) => {
  await openLibrary(page);
  await fabAction(page, "add-song");
  await sheet(page)
    .getByRole("textbox", { name: "Song link or search" })
    .fill(CATALOG_LINK);
  await sheet(page).getByRole("button", { name: "Import playlist" }).click();
  await expect(linkInput(page)).toHaveValue(CATALOG_LINK);
  await expect(dialog(page).getByTestId("import-check")).toContainText(
    "Covers",
  );
});

test("without a subscription the picker says so", async ({ page, testApi }) => {
  await openImport(page);
  await connectButton(page).click();
  await expect(
    dialog(page).getByRole("button", { name: "Gig Set" }),
  ).toBeVisible();
  await dialog(page).press("Escape");
  await testApi.setAppleMusicWriteFailure("no-subscription");
  await fabAction(page, "import-playlist");
  await expect(
    dialog(page).getByTestId("import-apple-music").getByRole("alert"),
  ).toContainText("needs an active Apple Music subscription");
});
