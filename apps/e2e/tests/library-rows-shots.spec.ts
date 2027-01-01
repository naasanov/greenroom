import { USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { apiAs, cards, openLibrary, sheet } from "./library-helpers.js";

test.setTimeout(120_000);

test("temporary screenshots", async ({ page, testApi, loginAs }) => {
  const seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const api = await apiAs(testApi, USERS.ava.email);
  for (const title of ["Wonderwall", "Nothing Here"]) {
    await api.post(`/bands/${seed.bands.nightOwls.id}/songs`, {
      data: { title, artist: "Fake Band", durationSeconds: 183 },
    });
  }
  const name = test.info().project.name;
  for (const title of ["Wonderwall", "Nothing Here"]) {
    await openLibrary(page);
    await cards(page).filter({ hasText: title }).click();
    await expect(sheet(page).getByTestId("song-actions")).toBeVisible();
    await expect(sheet(page).getByTestId("song-row-pending")).toHaveCount(0);
    await page.waitForTimeout(2500);
    for (const theme of ["dark", "light"]) {
      await page.evaluate(
        (dark) => document.documentElement.classList.toggle("dark", dark),
        theme === "dark",
      );
      await page.waitForTimeout(500);
      const probe = await sheet(page)
        .getByTestId("song-actions")
        .evaluate((card) =>
          Array.from(card.querySelectorAll("button[aria-label]")).map((b) => {
            const chain: string[] = [];
            for (let e: Element | null = b; e; e = e.parentElement) {
              const o = getComputedStyle(e).opacity;
              if (o !== "1") chain.push(`${e.tagName} opacity ${o}`);
            }
            const c = getComputedStyle(b);
            return `${b.getAttribute("aria-label")} color=${c.color} disabled=${(b as HTMLButtonElement).disabled} focus=${b === document.activeElement} hover=${b.matches(":hover")} ${chain.join(",")} ${b.innerHTML.slice(0, 60)}`;
          }),
        );
      console.log(title, theme, probe);
      await page.screenshot({
        path: `test-results/shot-${title.split(" ")[0]}-${theme}-${name}.png`,
      });
    }
  }
  throw new Error("temporary: upload the screenshots");
});
