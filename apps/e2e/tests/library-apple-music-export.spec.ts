import { SONGS, USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { catalog } from "./apple-music-helpers.js";
import { openLibrary } from "./library-helpers.js";

const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Export songs" });
const connectButton = (page: Page) =>
  dialog(page).getByTestId("export-apple-music-connect-button");
const exportButton = (page: Page) =>
  dialog(page).getByTestId("export-apple-music-button");

async function openExport(page: Page) {
  await openLibrary(page);
  await page.getByRole("button", { name: "Export to Spotify" }).click();
  await expect(dialog(page).getByLabel("Playlist name")).toBeVisible();
}

test.beforeEach(async ({ testApi, db }) => {
  await testApi.seed("band");
  await testApi.addAppleMusicSongs(
    await catalog(db, [SONGS.harborLights.id, SONGS.redLine.id]),
  );
});

test("connect in the dialog, export, and read what was skipped", async ({
  page,
  loginAs,
  testApi,
}) => {
  await loginAs(USERS.ava.email);
  await openExport(page);
  await dialog(page).getByLabel("Playlist name").fill("Owls on Apple Music");
  await expect(connectButton(page)).toHaveText(
    "Connect to Apple Music to export",
  );
  await connectButton(page).click();
  await expect(dialog(page).getByRole("status")).toHaveText(
    "Apple Music connected.",
  );
  await exportButton(page).click();

  const summary = dialog(page).getByTestId("export-summary");
  await expect(summary).toContainText(
    "Exported 2 songs to “Owls on Apple Music”.",
  );
  await expect(dialog(page).getByTestId("export-skipped")).toContainText(
    "Not found on Apple Music: ",
  );
  await expect(dialog(page).getByTestId("export-skipped")).toContainText(
    "Skyline Drive",
  );
  await expect(
    dialog(page).getByRole("link", { name: "View on Apple Music" }),
  ).toHaveAttribute("href", "https://music.apple.com/library/playlist/p.fake1");
  expect(await testApi.appleMusicCreatedPlaylists()).toHaveLength(1);
});

test("an expired sign-in asks to connect again, then exports", async ({
  page,
  loginAs,
  testApi,
}) => {
  await loginAs(USERS.ava.email);
  await openExport(page);
  await connectButton(page).click();
  await expect(exportButton(page)).toBeEnabled();
  await testApi.setAppleMusicWriteFailure("expired");
  await exportButton(page).click();
  await expect(dialog(page).getByTestId("export-apple-music-error")).toHaveText(
    "Your Apple Music sign-in expired. Connect again to export.",
  );
  await testApi.setAppleMusicWriteFailure(null);
  await connectButton(page).click();
  await exportButton(page).click();
  await expect(dialog(page).getByTestId("export-summary")).toBeVisible();
});

test("without a subscription the dialog says so and stays connected", async ({
  page,
  loginAs,
  testApi,
}) => {
  await loginAs(USERS.ava.email);
  await openExport(page);
  await connectButton(page).click();
  await expect(exportButton(page)).toBeEnabled();
  await testApi.setAppleMusicWriteFailure("no-subscription");
  await exportButton(page).click();
  await expect(dialog(page).getByTestId("export-apple-music-error")).toHaveText(
    "Saving playlists needs an active Apple Music subscription.",
  );
  await expect(exportButton(page)).toBeEnabled();
  await expect(connectButton(page)).toHaveCount(0);
  expect(await testApi.appleMusicCreatedPlaylists()).toEqual([]);

  await page.goto("/settings?tab=connections");
  await expect(page.getByTestId("settings-apple-music-status")).toHaveText(
    "Connected",
  );
});

test("a partly saved playlist is linked from the error", async ({
  page,
  loginAs,
  testApi,
}) => {
  await loginAs(USERS.ava.email);
  await openExport(page);
  await connectButton(page).click();
  await expect(exportButton(page)).toBeEnabled();
  await testApi.setAppleMusicWriteFailure("tracks-error");
  await exportButton(page).click();
  const error = dialog(page).getByTestId("export-apple-music-error");
  await expect(error).toContainText("0 songs were saved to the playlist.");
  await expect(
    error.getByRole("link", { name: "View the playlist on Apple Music" }),
  ).toBeVisible();
});

test("the dialog has no Apple Music action when the server has it off", async ({
  page,
  loginAs,
  testApi,
}) => {
  await testApi.setAppleMusicAvailable(false);
  await loginAs(USERS.ava.email);
  await openExport(page);
  await expect(dialog(page).getByTestId("export-youtube-action")).toBeVisible();
  await expect(
    dialog(page).getByTestId("export-apple-music-action"),
  ).toHaveCount(0);
});
