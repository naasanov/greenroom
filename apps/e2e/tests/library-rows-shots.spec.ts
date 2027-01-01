import { USERS, users } from "@greenroom/db";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import { apiAs, cards, openLibrary, sheet } from "./library-helpers.js";

test.setTimeout(180_000);

test("temporary screenshots", async ({ page, testApi, loginAs, db }) => {
  const seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const api = await apiAs(testApi, USERS.ava.email);
  const long =
    "Supercalifragilisticexpialidocious Nights (Extended Acoustic Reprise, Live from the Basement)";
  for (const data of [
    { title: "Wonderwall", artist: "Fake Band", durationSeconds: 183 },
    { title: "Nothing Here", artist: "Fake Band" },
    {
      title: long,
      artist: "The Extraordinarily Long Named Orchestra of Somewhere Far Away",
      durationSeconds: 754,
    },
  ]) {
    await api.post(`/bands/${seed.bands.nightOwls.id}/songs`, { data });
  }
  const name = test.info().project.name;
  const s = sheet(page);
  const shot = async (what: string) => {
    for (const colorScheme of ["dark", "light"] as const) {
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle("dark", dark),
        colorScheme === "dark",
      );
      await page.waitForTimeout(500);
      await page.screenshot({
        path: `test-results/shot-${what}-${colorScheme}-${name}.png`,
      });
    }
  };
  const open = async (title: string) => {
    await openLibrary(page);
    await cards(page).filter({ hasText: title }).click();
    await expect(s.getByTestId("song-actions")).toBeVisible();
    await expect(s.getByTestId("song-row-pending")).toHaveCount(0);
    await page.waitForTimeout(2500);
  };

  await open("Wonderwall");
  await shot("nobody-chosen");
  await db
    .update(users)
    .set({ musicProvider: "spotify" })
    .where(eq(users.id, USERS.ava.id));
  await open("Wonderwall");
  await shot("rows");
  await s.getByTestId("song-chords-menu").focus();
  await page.keyboard.press("Shift+Tab");
  await shot("focus");
  await s.getByTestId("song-tab-link").hover();
  await shot("hover");
  await s.getByTestId("music-provider-menu").click();
  await shot("music-menu");
  await page.keyboard.press("Escape");

  await open("Nothing Here");
  await shot("empty");
  const add = s.getByTestId("song-chords-add");
  if (await add.count()) await add.click();
  await s.getByTestId("song-tabs-add").click();
  await shot("empty-open");

  await open(long);
  await shot("long");
  await page.setViewportSize({
    width: page.viewportSize()!.width,
    height: 480,
  });
  await s.getByTestId("right-sheet-body").evaluate((el) => el.scrollTo(0, 260));
  await shot("scrolled");
  throw new Error("temporary: upload the screenshots");
});
