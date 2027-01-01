import { USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { apiAs, cards, openLibrary, sheet } from "./library-helpers.js";

test.setTimeout(60_000);

test("temporary screenshots", async ({ page, testApi, loginAs }) => {
  const seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const api = await apiAs(testApi, USERS.ava.email);
  for (const title of ["Wonderwall", "Nothing Here"]) {
    await api.post(`/bands/${seed.bands.nightOwls.id}/songs`, {
      data: { title, artist: "Fake Band" },
    });
  }
  const name = test.info().project.name;
  const shot = (what: string) =>
    page.screenshot({ path: `test-results/shot-${what}-${name}.png` });
  await openLibrary(page);
  await cards(page).filter({ hasText: "Wonderwall" }).click();
  await expect(sheet(page).getByTestId("song-tab-link")).toBeVisible();
  await page.waitForTimeout(800);
  await shot("row");
  await sheet(page).getByTestId("song-tabs-menu").click();
  await page.getByTestId("song-tabs-versions").click();
  await expect(page.getByTestId("song-tabs-version")).toHaveCount(4);
  await page.waitForTimeout(800);
  await shot("menu");
  await openLibrary(page);
  await cards(page).filter({ hasText: "Nothing Here" }).click();
  await expect(sheet(page).getByTestId("song-tabs-add")).toBeVisible();
  await page.waitForTimeout(800);
  await shot("empty");
  throw new Error("temporary: upload the screenshots");
});
