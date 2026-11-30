import {
  USERS,
  seedScenario,
  type BandSeedResult,
  type Database,
} from "@greenroom/db";
import type { Locator, Page } from "@playwright/test";
import { expect } from "../src/fixtures.js";

/**
 * The instant calendar specs treat as "now": a Sunday on the last day of a month, so today
 * sits in two neighbouring grids. It must stay ahead of the real date, because the API
 * judges gigs past or upcoming by its own clock (lineups lock once a gig date has passed).
 */
export const FIXED_NOW = new Date("2029-09-30T12:00:00Z");

/** Pins the browser's `Date` to FIXED_NOW; call before navigating. */
export const freezeClock = (page: Page) => page.clock.setFixedTime(FIXED_NOW);

/** Seeds the "band" scenario with dates relative to FIXED_NOW and pins the browser clock to it. */
export async function seedBandFrozen(
  page: Page,
  db: Database,
): Promise<BandSeedResult> {
  await freezeClock(page);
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

/** A calendar event chip or block by its title. */
export const eventIn = (page: Page, title: string): Locator =>
  calendar(page).locator(".fc-event", { hasText: title });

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
