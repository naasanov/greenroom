import {
  USERS,
  seedScenario,
  type BandSeedResult,
  type Database,
} from "@greenroom/db";
import type { Locator, Page } from "@playwright/test";
import { expect } from "../src/fixtures.js";
import { FIXED_NOW } from "../src/fixed-now.js";
import type { TestApi } from "../src/test-api.js";

export { FIXED_NOW };

/** Pins the browser's `Date` to FIXED_NOW; call before navigating. */
export const freezeClock = (page: Page) => page.clock.setFixedTime(FIXED_NOW);

/** Seeds the "band" scenario relative to FIXED_NOW and pins the browser and API clocks to it. */
export async function seedBandFrozen(
  page: Page,
  db: Database,
  testApi: TestApi,
): Promise<BandSeedResult> {
  await freezeClock(page);
  await testApi.setClock(FIXED_NOW);
  return (await seedScenario(db, "band", FIXED_NOW)) as BandSeedResult;
}

/** `YYYY-MM-DD` of FIXED_NOW plus `days`, in UTC (matches the seed's UTC gigs). */
export function isoDay(days = 0): string {
  const d = new Date(FIXED_NOW);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const AVA = USERS.ava.email;

/** The SideDrawer container (phone dialog or wide aside) holding `inner`. */
export const sideDrawerOf = (inner: Locator): Locator =>
  inner.locator("xpath=ancestor::*[@role='dialog' or self::aside][1]");

/** Closes a SideDrawer within `scope` via its "Close" icon button (chevron on phone, X on wide). */
export async function closeSideDrawer(scope: Locator) {
  await scope.getByRole("button", { name: "Close", exact: true }).click();
}

export const calendar = (page: Page) => page.getByTestId("calendar");

/** Asserts the month grid shows every given `YYYY-MM-DD`, so a broken FIXED_NOW layout fails clearly. */
export async function expectDaysShown(page: Page, ...dates: string[]) {
  for (const date of dates) {
    await expect(
      calendar(page).locator(
        `[data-grid] td.fc-daygrid-day[data-date="${date}"]`,
      ),
    ).toHaveCount(1);
  }
}

/** A calendar event chip or block by its title. */
export const eventIn = (page: Page, title: string): Locator =>
  calendar(page).locator(".fc-event", { hasText: title });

/** The open day list that tapping a month day shows below 640px. */
export const dayDrawer = (page: Page): Locator =>
  page
    .locator("[data-vaul-drawer]:not([data-exiting])")
    .filter({ has: page.getByTestId("day-list") });

/** Opens an event from the month grid: its chip from 640px up, its day's list below. */
export async function openFromMonth(page: Page, title: string) {
  const chip = eventIn(page, title).first();
  if (page.viewportSize()!.width >= 640) return chip.click();
  await calendar(page)
    .locator("td.fc-daygrid-day")
    .filter({ has: page.locator(".fc-event", { hasText: title }) })
    .first()
    .locator(".fc-daygrid-day-top")
    .click();
  await dayDrawer(page)
    .getByTestId("agenda-card")
    .filter({ hasText: title })
    .click();
  await expect(page.getByTestId("day-list")).toHaveCount(0);
}

/** Opens a gig deep link, waits for the drawer, and closes it, leaving the calendar on its date. */
export async function showGigDate(page: Page, gigId: string, title: string) {
  await page.goto(`/gigs/${gigId}`);
  const drawer = page.getByRole("dialog", { name: title });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(page).toHaveURL(/\/events$/);
  await expect(drawer).toBeHidden();
}

/**
 * Switches to Week view and pages with Next/Previous until the week holding
 * `date` (`YYYY-MM-DD`) is shown, since Week anchors on today when it shares the month.
 */
export async function showWeekOf(page: Page, date: string) {
  await page.getByRole("radio", { name: "Week" }).click();
  await expect(calendar(page)).toHaveAttribute("data-view", "week");
  const header = calendar(page).locator(
    `[data-grid] .fc-col-header-cell[data-date="${date}"]`,
  );
  const first = calendar(page)
    .locator("[data-grid] .fc-col-header-cell")
    .first();
  for (let i = 0; i < 20 && (await header.count()) === 0; i++) {
    const start = (await first.getAttribute("data-date")) ?? date;
    await page
      .getByRole("button", { name: date > start ? "Next" : "Previous" })
      .click();
    await expect(first).not.toHaveAttribute("data-date", start);
  }
  await expect(header).toBeVisible();
}

/** Picks "Gig" or "Practice" in the open create drawer and returns that form's pane. */
export async function pickSide(page: Page, side: "gig" | "practice") {
  await page
    .getByTestId(side === "gig" ? "split-pick-right" : "split-pick-left")
    .click();
  return page.getByTestId(side === "gig" ? "split-right" : "split-left");
}
