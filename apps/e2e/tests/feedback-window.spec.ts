import { USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { AVA, seedBandFrozen } from "./events-helpers.js";
import { fabAction, openLibrary } from "./library-helpers.js";
import { apiWithCookie, connectSpotify } from "./spotify-helpers.js";

const opener = (page: Page) =>
  page.getByRole("button", { name: "Send feedback" });
const feedback = (page: Page) => page.getByTestId("feedback-sheet");
const drawerWith = (page: Page, title: string) =>
  page.locator("[data-vaul-drawer]:not([data-exiting])", { hasText: title });

/** Seeds the band, logs in, and opens the club gig's drawer from its deep link. */
async function openGigDrawer(
  page: Page,
  db: Parameters<typeof seedBandFrozen>[1],
  testApi: Parameters<typeof seedBandFrozen>[2],
  loginAs: (email: string) => Promise<unknown>,
) {
  const seed = await seedBandFrozen(page, db, testApi);
  await loginAs(AVA);
  const gig = seed.gigs.upcomingClub;
  await page.goto(`/gigs/${gig.id}`);
  await expect(drawerWith(page, gig.title)).toBeVisible();
  return gig;
}

const place = async (page: Page) => {
  const b = (await feedback(page).boundingBox())!;
  return { x: Math.round(b.x), y: Math.round(b.y) };
};

test("opens over a gig drawer, takes typing, and leaves the drawer open", async ({
  page,
  db,
  testApi,
  loginAs,
}) => {
  const gig = await openGigDrawer(page, db, testApi, loginAs);
  await opener(page).click();
  const sheet = feedback(page);
  await expect(sheet).toBeVisible();
  await expect(drawerWith(page, gig.title)).toBeVisible();
  await expect(sheet.getByLabel("Category")).toBeFocused();
  // Real key presses fail if the drawer's focus trap pulls focus back out.
  const message = sheet.getByLabel("Message");
  await message.click();
  await message.pressSequentially("typed over a drawer");
  await expect(message).toHaveValue("typed over a drawer");
  await expect(message).toBeFocused();
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await sheet.getByRole("heading", { name: "Send feedback" }).click();
  await expect(drawerWith(page, gig.title)).toBeVisible();
  await expect(message).toHaveValue("typed over a drawer");
  await sheet.getByRole("button", { name: "Close" }).press("Enter");
  await expect(sheet).toBeHidden();
  await expect(drawerWith(page, gig.title)).toBeVisible();
});

test("Escape closes only the layer it is pressed in", async ({
  page,
  db,
  testApi,
  loginAs,
  isMobile,
}) => {
  test.skip(isMobile, "needs a hardware keyboard");
  const gig = await openGigDrawer(page, db, testApi, loginAs);
  await opener(page).click();
  const sheet = feedback(page);
  await sheet.getByLabel("Message").click();
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(drawerWith(page, gig.title)).toBeVisible();
  await opener(page).click();
  await expect(sheet).toBeVisible();
  await drawerWith(page, gig.title)
    .getByRole("heading", { name: gig.title })
    .first()
    .click();
  await page.keyboard.press("Escape");
  await expect(drawerWith(page, gig.title)).toHaveCount(0);
  await expect(sheet).toBeVisible();
});

test("floats above a modal dialog and stays usable without closing it", async ({
  page,
  testApi,
  loginAs,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "the phone sheet covers the page, so no dialog opens under it",
  );
  await testApi.seed("band");
  const { cookie } = await loginAs(USERS.ava.email);
  const api = await apiWithCookie(cookie);
  await connectSpotify(api);
  await api.dispose();
  await openLibrary(page);
  await opener(page).click();
  const sheet = feedback(page);
  const message = sheet.getByLabel("Message");
  await message.pressSequentially("before the dialog");
  await fabAction(page, "import-playlist");
  const dialog = page.getByRole("dialog", { name: "Import playlist" });
  await expect(dialog).toBeVisible();
  await expect(sheet).toBeVisible();
  // The modal's aria-hidden must not reach the window.
  await expect(sheet.getByRole("button", { name: "Close" })).toBeVisible();
  // The dialog's focus trap and overlay must not take these presses.
  await message.click();
  await message.pressSequentially(" and after");
  await expect(message).toHaveValue("before the dialog and after");
  await expect(message).toBeFocused();
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await expect(dialog).toBeVisible();
  await message.press("Escape");
  await expect(sheet).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});

test("a menu opened over the window stays open on a press inside it and closes alone on Escape", async ({
  page,
  testApi,
  loginAs,
  isMobile,
}) => {
  test.skip(
    isMobile,
    "the phone sheet covers the page, so no menu opens under it",
  );
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await openLibrary(page);
  await opener(page).click();
  const sheet = feedback(page);
  await expect(sheet).toBeVisible();
  // The window sits over the sort button, so open the menu from the keyboard.
  await page.getByRole("button", { name: "Sort songs" }).press("Enter");
  const menu = page.getByRole("menu");
  await expect(menu).toBeVisible();
  await sheet.getByRole("heading", { name: "Send feedback" }).click();
  await expect(menu).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(sheet).toBeVisible();
});

test("drags by its header, stays in the viewport, and keeps its place", async ({
  page,
  testApi,
  loginAs,
  isMobile,
}) => {
  test.skip(isMobile, "phones show the sheet");
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await page.goto("/events");
  await opener(page).click();
  const sheet = feedback(page);
  await expect(sheet).toBeVisible();
  // The header adds only the Close button to the tab order.
  await sheet.getByRole("button", { name: "Close" }).press("Tab");
  await expect(sheet.getByLabel("Category")).toBeFocused();
  await sheet.getByLabel("Message").fill("kept while dragging");
  const start = await place(page);
  const heading = sheet.getByRole("heading", { name: "Send feedback" });
  const grab = async () => {
    const h = (await heading.boundingBox())!;
    await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
    await page.mouse.down();
  };
  await grab();
  const h = (await heading.boundingBox())!;
  await page.mouse.move(h.x + h.width / 2 - 300, h.y + h.height / 2 + 120, {
    steps: 8,
  });
  await page.mouse.up();
  // No transition on left/top: the box sits at its inline position the moment the drag ends.
  const settled = await feedback(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const s = (el as HTMLElement).style;
    return (
      Math.abs(r.left - parseFloat(s.left)) < 1 &&
      Math.abs(r.top - parseFloat(s.top)) < 1
    );
  });
  expect(settled).toBe(true);
  await expect
    .poll(() => place(page))
    .toEqual({
      x: start.x - 300,
      y: start.y + 120,
    });
  await expect(sheet.getByLabel("Message")).toHaveValue("kept while dragging");
  // Dragging past the top-left corner stops at the viewport edge.
  await grab();
  await page.mouse.move(2, 2, { steps: 8 });
  await page.mouse.up();
  await expect.poll(() => place(page)).toEqual({ x: 0, y: 0 });
  // Past the bottom-right corner too.
  await grab();
  await page.mouse.move(1278, 798, { steps: 8 });
  await page.mouse.up();
  const viewport = page.viewportSize()!;
  await expect
    .poll(async () => {
      const b = (await sheet.boundingBox())!;
      return (
        b.x + b.width <= viewport.width + 1 &&
        b.x + b.width > viewport.width - 2 &&
        b.y + b.height <= viewport.height + 1 &&
        b.y + b.height > viewport.height - 2
      );
    })
    .toBe(true);
  // A smaller window pulls it back in.
  await page.setViewportSize({ width: 900, height: 600 });
  await expect
    .poll(async () => {
      const b = (await sheet.boundingBox())!;
      return b.x + b.width <= 901 && b.y + b.height <= 601;
    })
    .toBe(true);
  const kept = await place(page);
  await sheet.getByRole("button", { name: "Close" }).click();
  await expect(sheet).toBeHidden();
  await expect(opener(page)).toBeFocused();
  await opener(page).click();
  await expect(sheet).toBeVisible();
  await expect.poll(() => place(page)).toEqual(kept);
  await expect(sheet.getByLabel("Message")).toHaveValue("kept while dragging");
});
