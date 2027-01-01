import { SONGS, USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { catalog } from "./apple-music-helpers.js";
import { openLibrary } from "./library-helpers.js";

test.setTimeout(90_000);

test("temporary screenshots", async ({ page, testApi, loginAs, db }) => {
  await testApi.seed("band");
  await testApi.addAppleMusicSongs(
    await catalog(db, [SONGS.harborLights.id, SONGS.redLine.id]),
  );
  await loginAs(USERS.ava.email);
  const name = test.info().project.name;
  const shot = async (what: string) => {
    await page.waitForTimeout(800);
    await page.screenshot({ path: `test-results/shot-${what}-${name}.png` });
  };
  const row = page.getByTestId("settings-apple-music");
  const dialog = page.getByRole("dialog", { name: "Export songs" });
  const open = async () => {
    await openLibrary(page);
    await page.getByRole("button", { name: "Export to Spotify" }).click();
    await expect(dialog.getByLabel("Playlist name")).toBeVisible();
  };

  await page.goto("/settings?tab=connections");
  await row.scrollIntoViewIfNeeded();
  await shot("settings-off");
  await open();
  await expect(
    dialog.getByTestId("export-apple-music-connect-button"),
  ).toBeEnabled();
  await shot("dialog-connect");
  await dialog.getByTestId("export-apple-music-connect-button").click();
  await expect(dialog.getByTestId("export-apple-music-button")).toBeEnabled();
  await shot("dialog-connected");
  await testApi.setAppleMusicWriteFailure("tracks-error");
  await dialog.getByTestId("export-apple-music-button").click();
  await expect(dialog.getByTestId("export-apple-music-error")).toBeVisible();
  await shot("dialog-partial");
  await testApi.setAppleMusicWriteFailure(null);
  await dialog.getByTestId("export-apple-music-button").click();
  await expect(dialog.getByTestId("export-summary")).toBeVisible();
  await shot("dialog-result");
  await page.goto("/settings?tab=connections");
  await expect(row.getByRole("button", { name: "Disconnect" })).toBeVisible();
  await row.scrollIntoViewIfNeeded();
  await shot("settings-on");
  throw new Error("temporary: upload the screenshots");
});
