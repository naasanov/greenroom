import { PRACTICE_SERIES, USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { seedBandFrozen } from "./events-helpers.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";

// Route stubs cannot intercept requests from a page controlled by the service worker (WebKit).
test.use({ serviceWorkers: "block" });

test.beforeEach(async ({ page, db, loginAs, testApi }) => {
  await seedBandFrozen(page, db, testApi);
  await loginAs(USERS.ava.email);
});

test("a practice row in Used in links to its occurrence and opens it", async ({
  page,
}) => {
  await openLibrary(page);
  await cards(page).filter({ hasText: "Red Line" }).click();
  const link = sheet(page)
    .getByTestId("used-in")
    .getByRole("link", { name: "Weekly practice" });
  await expect(link).toBeVisible();
  const href = await link.getAttribute("href");
  expect(href).toMatch(
    new RegExp(
      `^/practices/${PRACTICE_SERIES.weekly}\\?date=\\d{4}-\\d{2}-\\d{2}$`,
    ),
  );

  await link.click();
  await expect(page).toHaveURL(new RegExp(`${href!.replace("?", "\\?")}$`));
  await expect(page.getByTestId("practice-when")).toBeVisible({
    timeout: 20_000,
  });
  await expect(
    page.getByText("This practice has no occurrence on that date."),
  ).toHaveCount(0);
});
