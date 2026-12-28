import { users, type Database } from "@greenroom/db";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import { fakeSpotifyConsent } from "./spotify-helpers.js";

const EMAIL = "listener@example.com";

test.beforeEach(async ({ loginAs }) => {
  await loginAs(EMAIL);
});

const providerOf = async (db: Database) =>
  (
    await db
      .select({ p: users.musicProvider })
      .from(users)
      .where(eq(users.email, EMAIL))
  )[0]?.p ?? null;

test("onboarding can be continued without choosing a music app", async ({
  page,
  db,
}) => {
  await page.goto("/welcome");
  const section = page.getByTestId("welcome-music-provider");
  await expect(section).toContainText("Where do you listen to music?");
  await expect(section.getByRole("radio", { checked: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/welcome/);
  expect(await providerOf(db)).toBeNull();
});

test("onboarding saves the picked music app and offers no connection for Apple Music", async ({
  page,
  db,
}) => {
  await page.goto("/welcome");
  const section = page.getByTestId("welcome-music-provider");
  await section.getByRole("radio", { name: "Apple Music" }).click();
  await expect(page.getByTestId("welcome-spotify-connect")).toHaveCount(0);
  await expect(page.getByTestId("welcome-youtube-connect")).toHaveCount(0);
  await section.getByRole("radio", { name: "YouTube Music" }).click();
  await expect(page.getByTestId("welcome-spotify-connect")).toHaveCount(0);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/welcome/);
  await expect.poll(() => providerOf(db)).toBe("youtube-music");
});

test("choosing Spotify offers an optional connect that does not block Continue", async ({
  page,
  db,
}) => {
  await page.goto("/welcome");
  await page
    .getByTestId("welcome-music-provider")
    .getByRole("radio", { name: "Spotify" })
    .click();
  await expect(
    page.getByTestId("welcome-spotify-connect").getByRole("button", {
      name: "Connect Spotify",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/welcome/);
  await expect.poll(() => providerOf(db)).toBe("spotify");
});

test("choosing YouTube Music offers an optional YouTube connect that does not block Continue", async ({
  page,
  db,
}) => {
  await page.goto("/welcome");
  await page
    .getByTestId("welcome-music-provider")
    .getByRole("radio", { name: "YouTube Music" })
    .click();
  await expect(
    page.getByTestId("welcome-youtube-connect").getByRole("button", {
      name: "Connect YouTube",
    }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/welcome/);
  await expect.poll(() => providerOf(db)).toBe("youtube-music");
});

test("the YouTube connect prompt starts the connect flow and keeps the choice", async ({
  page,
  db,
}) => {
  await page.goto("/welcome");
  await page
    .getByTestId("welcome-music-provider")
    .getByRole("radio", { name: "YouTube Music" })
    .click();
  const started = page.waitForRequest(/\/integrations\/youtube\/start\?/);
  await page.getByRole("button", { name: "Connect YouTube" }).click();
  const url = new URL((await started).url());
  expect(url.searchParams.get("redirectTo")).toContain("/welcome");
  await expect.poll(() => providerOf(db)).toBe("youtube-music");
});

test("connecting Spotify from onboarding returns to the form with the choice kept", async ({
  page,
  db,
}) => {
  await fakeSpotifyConsent(page);
  await page.goto("/welcome");
  const section = page.getByTestId("welcome-music-provider");
  await section.getByRole("radio", { name: "Spotify" }).click();
  await page.getByRole("button", { name: "Connect Spotify" }).click();

  await expect(page.getByText("Spotify connected.")).toBeVisible();
  await expect(page).toHaveURL(/\/welcome/);
  await expect(section.getByRole("radio", { name: "Spotify" })).toBeChecked();
  expect(await providerOf(db)).toBe("spotify");
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page).not.toHaveURL(/\/welcome/);
});
