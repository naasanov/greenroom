import { USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { fakeYoutubeConsent } from "./youtube-helpers.js";

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
});

test("connect and disconnect YouTube from settings", async ({ page }) => {
  await fakeYoutubeConsent(page);
  await page.goto("/settings?tab=connections");
  const status = page.getByTestId("settings-youtube-status");
  await expect(status).toHaveText("Not connected");
  await page.getByRole("button", { name: "Connect YouTube" }).click();
  await expect(status).toHaveText(/^Connected as /);
  await expect(page.getByText("YouTube connected.")).toBeVisible();
  await expect(page).toHaveURL(/\/settings\?tab=connections$/);

  await page
    .getByTestId("settings-youtube")
    .getByRole("button", { name: "Disconnect" })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Disconnect" })
    .click();
  await expect(status).toHaveText("Not connected");
});

test("a denied login shows an error in settings", async ({ page }) => {
  await fakeYoutubeConsent(page, "deny");
  await page.goto("/settings?tab=connections");
  await page.getByRole("button", { name: "Connect YouTube" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "Couldn't connect" }),
  ).toBeVisible();
  await expect(page.getByTestId("settings-youtube-status")).toHaveText(
    "Not connected",
  );
  await expect(page).toHaveURL(/\/settings\?tab=connections$/);
});
