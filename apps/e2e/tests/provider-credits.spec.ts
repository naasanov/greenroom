import { BANDS, SONGS, USERS, bands, gigs } from "@greenroom/db";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import { seedBandFrozen } from "./events-helpers.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";

test("song rows and the sheet credit Spotify or YouTube", async ({
  page,
  testApi,
  loginAs,
}) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await openLibrary(page);
  const spotify = cards(page).filter({ hasText: "Skyline Drive" });
  await expect(spotify.getByTestId("spotify-credit")).toHaveAttribute(
    "href",
    "https://open.spotify.com/track/spotify-track-skyline",
  );
  await expect(
    cards(page)
      .filter({ hasText: "Midnight Train" })
      .getByTestId("youtube-credit"),
  ).toHaveAttribute("href", /youtube\.com/);
  const typed = cards(page).filter({ hasText: "Original One" });
  await expect(typed).toBeVisible();
  await expect(typed.getByTestId("spotify-credit")).toHaveCount(0);
  await expect(typed.getByTestId("youtube-credit")).toHaveCount(0);

  await page.goto(`/songs/${SONGS.skyline.id}`);
  await expect(sheet(page).getByTestId("spotify-credit")).toBeVisible();
});

test("a venue picked from Places is credited on the gig and public calendar", async ({
  page,
  browser,
  testApi,
  loginAs,
  db,
}) => {
  const seed = await seedBandFrozen(page, db, testApi);
  const gig = seed.gigs.tentative;
  await db
    .update(gigs)
    .set({ venueName: "Bowery Ballroom", googlePlaceId: "fake-place-bowery" })
    .where(eq(gigs.id, gig.id));
  await loginAs(USERS.ava.email);
  await page.goto(`/gigs/${gig.id}`);
  await expect(
    page
      .getByRole("dialog", { name: gig.title })
      .getByTestId("google-maps-credit"),
  ).toBeVisible();

  const token = "provider-credits-public-token";
  await db
    .update(bands)
    .set({ publicCalendarToken: token })
    .where(eq(bands.id, BANDS.nightOwls.id));
  const anon = await browser.newContext();
  const pub = await anon.newPage();
  await pub.goto(new URL(`/c/${token}`, page.url()).href);
  await expect(pub.getByTestId("google-maps-credit")).toBeVisible();
  await anon.close();
});

test("the venue picker credits Google Maps under its suggestions", async ({
  page,
  testApi,
  loginAs,
  db,
}) => {
  const seed = await seedBandFrozen(page, db, testApi);
  const gig = seed.gigs.tentative;
  await loginAs(USERS.ava.email);
  await page.goto(`/gigs/${gig.id}`);
  const drawer = page.getByRole("dialog", { name: gig.title });
  await drawer.getByRole("button", { name: "Edit details" }).click();
  await drawer.getByPlaceholder("Search for a venue").fill("bowery");
  await expect(
    drawer.getByRole("listbox", { name: "Venue suggestions" }),
  ).toBeVisible();
  await expect(drawer.getByTestId("google-maps-credit")).toBeVisible();
  await drawer.getByRole("option", { name: /Bowery Ballroom/ }).click();
  await expect(drawer.getByRole("listbox")).toHaveCount(0);
  await expect(drawer.getByTestId("google-maps-credit")).toBeVisible();
});

test("the terms page is public and links YouTube's terms", async ({ page }) => {
  await page.goto("/sign-in");
  await page.getByRole("link", { name: "Terms", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Terms of Use" }),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "YouTube Terms of Service" }),
  ).toHaveAttribute("href", "https://www.youtube.com/t/terms");
  await page.getByRole("link", { name: "Privacy Policy", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "YouTube", exact: true }),
  ).toBeVisible();
});
