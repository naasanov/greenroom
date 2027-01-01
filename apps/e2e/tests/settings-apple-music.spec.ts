import type { Page } from "@playwright/test";
import { USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";

test.beforeEach(async ({ testApi }) => {
  await testApi.seed("band");
});

const row = (page: Page) => page.getByTestId("settings-apple-music");
const status = (page: Page) => page.getByTestId("settings-apple-music-status");
const connectButton = (page: Page) =>
  page.getByRole("button", { name: "Connect Apple Music" });

test("connect and disconnect Apple Music from settings", async ({
  page,
  loginAs,
}) => {
  await loginAs(USERS.ava.email);
  await page.goto("/settings?tab=connections");
  await expect(status(page)).toHaveText("Not connected");
  await connectButton(page).click();
  await expect(status(page)).toHaveText("Connected");
  await expect(page.getByText("Apple Music connected.")).toBeVisible();

  await row(page).getByRole("button", { name: "Disconnect" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(status(page)).toHaveText("Not connected");
  await connectButton(page).click();
  await expect(status(page)).toHaveText("Connected");
});

test("a failed connect offers to try again in place", async ({
  page,
  loginAs,
  testApi,
}) => {
  await loginAs(USERS.ava.email);
  await page.goto("/settings?tab=connections");
  await testApi.refuseAppleMusicDeveloperToken();
  await connectButton(page).click();
  await expect(row(page).getByRole("alert")).toHaveText(
    "Couldn't connect Apple Music. Saving playlists needs an Apple Music subscription.",
  );
  await row(page).getByRole("button", { name: "Try again" }).click();
  await expect(status(page)).toHaveText("Connected");
});

test("a second person on the same browser is not connected", async ({
  page,
  context,
  loginAs,
}) => {
  await loginAs(USERS.ava.email);
  await page.goto("/settings?tab=connections");
  await connectButton(page).click();
  await expect(status(page)).toHaveText("Connected");

  await context.clearCookies();
  await loginAs(USERS.ben.email);
  await page.goto("/settings?tab=connections");
  await expect(status(page)).toHaveText("Not connected");
});

test("nothing about Apple Music shows when the server has it off", async ({
  page,
  loginAs,
  testApi,
}) => {
  await testApi.setAppleMusicAvailable(false);
  await loginAs(USERS.ava.email);
  await page.goto("/settings?tab=connections");
  await expect(page.getByTestId("settings-youtube-status")).toHaveText(
    "Not connected",
  );
  await expect(row(page)).toHaveCount(0);
});
