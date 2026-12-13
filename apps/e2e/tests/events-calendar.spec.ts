import { gigs, type BandSeedResult } from "@greenroom/db";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import {
  AVA,
  calendar,
  eventIn,
  pickSide,
  seedBandFrozen,
  showGigDate,
  showWeekOf,
} from "./events-helpers.js";

let seed: BandSeedResult;

const SHOWN_HARNESS =
  ".fc-daygrid-event-harness:not(.fc-daygrid-event-harness-abs)";

/** Vertical space between each pair of stacked chips in a day cell, top to bottom. */
const chipGaps = (cell: Locator) =>
  cell.locator(".fc-daygrid-event-harness .fc-event").evaluateAll((chips) =>
    chips
      .filter((c) => c.checkVisibility({ visibilityProperty: true }))
      .map((c) => c.getBoundingClientRect())
      .sort((a, b) => a.top - b.top)
      .flatMap((r, i, all) => (i ? [r.top - all[i - 1]!.bottom] : [])),
  );

const shiftIso = (date: string, days: number) =>
  new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000)
    .toISOString()
    .slice(0, 10);

/**
 * A synthetic one-finger gesture on `target`. A leftward one starts at the right
 * edge so a short one can end inside the same element; no travel is a tap.
 */
const swipeAcross = (target: Locator, dx: number, dy = 0) =>
  target.evaluate(
    (el, d) => {
      const box = el.getBoundingClientRect();
      const x = d.dx < 0 ? box.right - 1 : box.left + box.width / 2;
      const y = box.top + Math.min(60, box.height / 2);
      const touch = (px: number, py: number) =>
        new Touch({
          identifier: 1,
          target: el,
          clientX: px,
          clientY: py,
          pageX: px + window.scrollX,
          pageY: py + window.scrollY,
        });
      const fire = (type: string, t: Touch, list: Touch[]) =>
        el.dispatchEvent(
          new TouchEvent(type, {
            bubbles: true,
            cancelable: true,
            touches: list,
            changedTouches: [t],
          }),
        );
      const a = touch(x, y);
      fire("touchstart", a, [a]);
      fire("touchend", touch(x + d.dx, y + d.dy), []);
    },
    { dx, dy },
  );

test.beforeEach(async ({ page, db, loginAs, testApi }) => {
  seed = await seedBandFrozen(page, db, testApi);
  await loginAs(AVA);
});

test("month is the default view and shows a today marker", async ({ page }) => {
  await page.goto("/events");
  await expect(calendar(page)).toHaveAttribute("data-view", "month");
  await expect(calendar(page).locator(".fc-daygrid-body")).toBeVisible();
  await expect(calendar(page).locator(".fc-day-today")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Add event" })).toBeVisible();
});

test("month/week choice persists across reloads", async ({ page }) => {
  await page.goto("/events");
  await page.getByRole("radio", { name: "Week" }).click();
  await expect(calendar(page)).toHaveAttribute("data-view", "week");
  await expect(calendar(page).locator(".fc-timegrid")).toBeVisible();
  await page.reload();
  await expect(calendar(page)).toHaveAttribute("data-view", "week");
  await page.getByRole("radio", { name: "Month" }).click();
  await expect(calendar(page)).toHaveAttribute("data-view", "month");
});

test("Today jumps back after paging away", async ({ page }) => {
  await page.goto("/events");
  const title = page.getByTestId("calendar-title");
  const start = await title.textContent();
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  await expect(title).not.toHaveText(start ?? "");
  await page.getByRole("button", { name: "Today" }).click();
  await expect(title).toHaveText(start ?? "");
});

test("gigs and practices render as color-coded chips on their days", async ({
  page,
}) => {
  const gig = seed.gigs.upcomingClub;
  await showGigDate(page, gig.id, gig.title);

  const gigChip = eventIn(page, gig.title);
  await expect(gigChip).toHaveClass(/gr-gig/);
  await expect(gigChip).toContainText("8p");
  const cell = calendar(page).locator(`td[data-date="${gig.date}"]`);
  await expect(cell.locator(".fc-event", { hasText: gig.title })).toBeVisible();

  await expect(eventIn(page, seed.practice.title).first()).toHaveClass(
    /gr-practice/,
  );
});

test("a gig with a date but no time sits in the all-day strip", async ({
  page,
}) => {
  const gig = seed.gigs.tentative;
  await showGigDate(page, gig.id, gig.title);
  await showWeekOf(page, gig.date);
  const allDay = calendar(page).locator(".fc-timegrid .fc-daygrid-body");
  await expect(
    allDay.locator(".fc-event", { hasText: gig.title }),
  ).toBeVisible();
});

test("timed events appear in the week time grid", async ({ page }) => {
  const gig = seed.gigs.upcomingClub;
  await showGigDate(page, gig.id, gig.title);
  await showWeekOf(page, gig.date);
  const block = calendar(page).locator(".fc-timegrid-event", {
    hasText: gig.title,
  });
  await expect(block).toBeVisible();
  await expect(block).toContainText("8:00 PM");
});

for (const view of ["Month", "Week"] as const) {
  test(`${view} view has no horizontal page scroll`, async ({ page }) => {
    await page.goto("/events");
    await page.getByRole("radio", { name: view }).click();
    await expect(calendar(page)).toHaveAttribute(
      "data-view",
      view.toLowerCase(),
    );
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
}

test("the gig opened from a deep link is highlighted on the calendar", async ({
  page,
}) => {
  const gig = seed.gigs.upcomingClub;
  await page.goto(`/gigs/${gig.id}`);
  await expect(page.getByRole("dialog", { name: gig.title })).toBeVisible();
  const chip = calendar(page).locator(".fc-event.gr-selected", {
    hasText: gig.title,
  });
  await expect(chip).toBeVisible();
  await expect(chip.locator("[data-selected='true']")).toHaveCount(1);
  await expect(calendar(page).locator("[data-selected='true']")).toHaveCount(1);
});

test("a horizontal swipe pages the calendar and a vertical one does not", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName === "webkit",
    "WebKit cannot construct synthetic touches",
  );
  await page.goto("/events");
  const title = page.getByTestId("calendar-title");
  const start = (await title.textContent()) ?? "";
  const harness = calendar(page).locator(".fc-view-harness").first();
  const swipe = (dx: number, dy: number) => swipeAcross(harness, dx, dy);
  await swipe(-30, 0);
  await expect(title).toHaveText(start);
  await swipe(-120, 150);
  await expect(title).toHaveText(start);
  await swipe(-120, 10);
  await expect(title).not.toHaveText(start);
  const next = (await title.textContent()) ?? "";
  await swipe(120, 10);
  await expect(title).toHaveText(start);
  expect(next).not.toBe(start);
});

test("month chips are thin single rows however many events a day has", async ({
  page,
  db,
}) => {
  const one = seed.gigs.upcomingClub;
  const day = (n: number) => shiftIso(one.date, n);
  const long = "A very long gig title that cannot fit inside one day cell";
  await db.insert(gigs).values(
    [1, 1, 2, 2, 2, 2, 2].map((offset, i) => ({
      bandId: seed.bands.nightOwls.id,
      title: `${long} ${i}`,
      date: day(offset),
    })),
  );
  await showGigDate(page, one.id, one.title);
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 844 });
    for (const [date, shown] of [
      [day(0), 1],
      [day(1), 2],
      [day(2), 3],
    ] as const) {
      const cell = calendar(page).locator(`td[data-date="${date}"]`);
      await expect(
        cell.locator(`${SHOWN_HARNESS} .fc-event`),
        `${width}px ${date}`,
      ).toHaveCount(shown);
      await expect
        .poll(() =>
          cell.evaluate((el, sel) => {
            const c = el.getBoundingClientRect();
            const chips = [...el.querySelectorAll(`${sel} .fc-event`)];
            const rows = [
              ...chips,
              ...el.querySelectorAll(".fc-daygrid-more-link"),
            ].map((n) => n.getBoundingClientRect());
            return chips.every((chip) => {
              const r = chip.getBoundingClientRect();
              const title = chip.querySelector<HTMLElement>(".gr-chip-title")!;
              return (
                r.height <= 20 &&
                r.width > c.width - 12 &&
                r.left >= c.left - 0.5 &&
                r.right <= c.right + 0.5 &&
                getComputedStyle(title).textOverflow === "ellipsis" &&
                title.getBoundingClientRect().right <= r.right + 0.5
              );
            })
              ? rows.every((r) => r.bottom <= c.bottom + 0.5)
              : false;
          }, SHOWN_HARNESS),
        )
        .toBe(true);
      const gaps = await chipGaps(cell);
      expect(gaps, `${width}px ${date}`).toHaveLength(shown - 1);
      for (const gap of gaps) {
        expect(gap, `${width}px ${date}`).toBeGreaterThanOrEqual(1);
        expect(gap, `${width}px ${date}`).toBeLessThanOrEqual(2);
      }
    }
  }
});

test("Month to Week keeps the paged-to month instead of snapping to today", async ({
  page,
}) => {
  await page.goto("/events");
  // The anchor is two months out so its week can never contain today.
  await page.getByRole("button", { name: "Next" }).click();
  await page.getByRole("button", { name: "Next" }).click();
  const firstDay = calendar(page)
    .locator("[data-grid] .fc-daygrid-day:not(.fc-day-other)")
    .first();
  await expect(firstDay).toHaveAttribute("data-date", /\d{4}-\d{2}-01/);
  const anchor = (await firstDay.getAttribute("data-date")) ?? "";
  await page.getByRole("radio", { name: "Week" }).click();
  await expect(calendar(page)).toHaveAttribute("data-view", "week");
  await expect(
    calendar(page).locator(
      `[data-grid] .fc-col-header-cell[data-date="${anchor}"]`,
    ),
  ).toBeVisible();
  await expect(calendar(page).locator(".fc-day-today")).toHaveCount(0);
});

test("month chips stay inside their day cell and clip long titles", async ({
  page,
}) => {
  await page.goto("/events");
  const chips = calendar(page).locator(".fc-dayGridMonth-view .fc-event");
  await expect(chips.first()).toBeVisible();
  const bad = await chips.evaluateAll((els) =>
    els.flatMap((el) => {
      const cell = el.closest("td.fc-daygrid-day")!.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const inside = r.left >= cell.left - 0.5 && r.right <= cell.right + 0.5;
      const clipped = el.scrollWidth <= el.clientWidth;
      return inside && clipped ? [] : [el.textContent];
    }),
  );
  expect(bad).toEqual([]);
});

test("from 640px up a chip opens its event, +N more lists the rest and empty space adds", async ({
  page,
  db,
}) => {
  test.skip(page.viewportSize()!.width < 640, "wide layout");
  const gig = seed.gigs.upcomingClub;
  await db.insert(gigs).values(
    ["Second", "Third", "Fourth"].map((title) => ({
      bandId: seed.bands.nightOwls.id,
      title,
      date: gig.date,
    })),
  );
  await showGigDate(page, gig.id, gig.title);
  const cell = calendar(page).locator(`td[data-date="${gig.date}"]`);
  await cell.locator(".fc-daygrid-more-link").click();
  const popover = calendar(page).locator(".fc-popover");
  await expect(popover.locator(".fc-event")).toHaveCount(4);
  await popover.locator(".fc-popover-close").click();
  await expect(popover).toHaveCount(0);

  // "Second" is untimed, so it sorts ahead of the seeded gig into a shown row.
  await cell
    .locator(`${SHOWN_HARNESS} .fc-event`, { hasText: "Second" })
    .click();
  const drawer = page.getByRole("dialog", { name: "Second" });
  await expect(drawer).toBeVisible();
  await drawer.getByRole("button", { name: "Close" }).click();
  await expect(drawer).toBeHidden();

  // The space beside a chip belongs to the day, not to the chip.
  const chip = (await cell
    .locator(`${SHOWN_HARNESS} .fc-event`)
    .first()
    .boundingBox())!;
  const day = (await cell.boundingBox())!;
  await page.mouse.click(day.x + 1.5, chip.y + chip.height / 2);
  const pane = await pickSide(page, "gig");
  await expect(pane.getByLabel("Date", { exact: true })).toHaveValue(gig.date);
});

test.describe("phone month view", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  // Each test taps many points of a box and reloads between create drawers.
  test.describe.configure({ timeout: 60_000 });

  const cellOf = (page: Page, date: string) =>
    calendar(page).locator(
      `[data-grid] td.fc-daygrid-day[data-date="${date}"]`,
    );

  const chipsIn = (page: Page, date: string) =>
    cellOf(page, date).locator(".fc-daygrid-event-harness > .fc-event:visible");

  type Point = (cell: Box, row: Box) => [x: number, y: number];
  type Box = { x: number; y: number; width: number; height: number };

  // Points within a day box; `row` is its date number or one of its chips.
  const bottom: Point = (c) => [c.x + c.width / 2, c.y + c.height - 2];
  const bottomLeft: Point = (c) => [c.x + 2, c.y + c.height - 2];
  const bottomRight: Point = (c) => [c.x + c.width - 2, c.y + c.height - 2];
  const leftOf: Point = (c, row) => [c.x + 1.5, row.y + row.height / 2];
  const rightOf: Point = (c, row) => [
    c.x + c.width - 1.5,
    row.y + row.height / 2,
  ];
  const above: Point = (c, row) => [c.x + c.width / 2, row.y - 2];
  const onIt: Point = (_, row) => [
    row.x + row.width / 2,
    row.y + row.height / 2,
  ];

  /** A real touch tap at `point` of a day box. */
  async function tap(page: Page, date: string, point: Point, row?: Locator) {
    const cell = cellOf(page, date);
    await cell.evaluate((el) => el.scrollIntoView({ block: "center" }));
    const target = row ?? cell.locator(".fc-daygrid-day-number");
    await page.touchscreen.tap(
      ...point((await cell.boundingBox())!, (await target.boundingBox())!),
    );
  }

  /** Expects the create drawer pre-filled with `date`, then reloads the month. */
  async function expectCreate(page: Page, date: string) {
    const pane = await pickSide(page, "gig");
    await expect(pane.getByLabel("Date", { exact: true })).toHaveValue(date);
    // No event opened along with it.
    await expect(page).toHaveURL(/\/events$/);
    await showGigDate(
      page,
      seed.gigs.upcomingClub.id,
      seed.gigs.upcomingClub.title,
    );
  }

  /** Expects the event drawer for `title` and no create drawer, then closes it. */
  async function expectOpen(page: Page, title: string) {
    const drawer = page.getByRole("dialog", { name: title });
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId("split-viewport")).toHaveCount(0);
    await drawer.getByRole("button", { name: "Close" }).click();
    await expect(page).toHaveURL(/\/events$/);
    await expect(drawer).toBeHidden();
  }

  test("a tap anywhere in an empty day starts an event there", async ({
    page,
  }) => {
    const gig = seed.gigs.upcomingClub;
    const empty = shiftIso(gig.date, 1);
    await showGigDate(page, gig.id, gig.title);
    await expect(cellOf(page, empty).locator(".fc-event")).toHaveCount(0);
    for (const point of [bottom, bottomLeft, bottomRight, onIt]) {
      await tap(page, empty, point);
      await expectCreate(page, empty);
    }
  });

  test("a one event day opens it below the date number and adds on the date row", async ({
    page,
  }) => {
    const gig = seed.gigs.upcomingClub;
    await showGigDate(page, gig.id, gig.title);
    const chip = chipsIn(page, gig.date);
    await expect(chip).toHaveCount(1);
    for (const point of [
      onIt,
      leftOf,
      rightOf,
      bottom,
      bottomLeft,
      bottomRight,
    ]) {
      await tap(page, gig.date, point, chip);
      await expectOpen(page, gig.title);
    }
    for (const point of [onIt, leftOf, rightOf]) {
      await tap(page, gig.date, point);
      await expectCreate(page, gig.date);
    }
    // The last pixel of the date row, right above the chip.
    await tap(page, gig.date, above, chip);
    await expectCreate(page, gig.date);
  });

  test("a full day splits the area below the date number between its rows", async ({
    page,
    db,
  }) => {
    const gig = seed.gigs.upcomingClub;
    await db.insert(gigs).values(
      ["Second", "Third", "Fourth"].map((title) => ({
        bandId: seed.bands.nightOwls.id,
        title,
        date: gig.date,
      })),
    );
    await showGigDate(page, gig.id, gig.title);
    const chips = chipsIn(page, gig.date);
    await expect(chips).toHaveCount(3);
    const titles = await chips.locator(".gr-chip-title").allTextContents();
    for (const [i, title] of titles.entries()) {
      for (const point of [leftOf, rightOf, onIt]) {
        await tap(page, gig.date, point, chips.nth(i));
        await expectOpen(page, title);
      }
    }

    const more = cellOf(page, gig.date).locator(".fc-daygrid-more-link");
    const popover = calendar(page).locator(".fc-popover");
    for (const point of [onIt, rightOf, bottom, bottomLeft, bottomRight]) {
      await tap(page, gig.date, point, more);
      await expect(popover.locator(".fc-event")).toHaveCount(4);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await popover.locator(".fc-popover-close").click();
      await expect(popover).toHaveCount(0);
    }

    await tap(page, gig.date, rightOf);
    await expectCreate(page, gig.date);
  });

  test("with two events the last one owns the bottom of the box", async ({
    page,
    db,
  }) => {
    const gig = seed.gigs.upcomingClub;
    await db.insert(gigs).values({
      bandId: seed.bands.nightOwls.id,
      title: "Second",
      date: gig.date,
    });
    await showGigDate(page, gig.id, gig.title);
    const chips = chipsIn(page, gig.date);
    await expect(chips).toHaveCount(2);
    const [first, last] = await chips
      .locator(".gr-chip-title")
      .allTextContents();
    await tap(page, gig.date, leftOf, chips.first());
    await expectOpen(page, first!);
    for (const point of [bottom, bottomLeft, bottomRight]) {
      await tap(page, gig.date, point);
      await expectOpen(page, last!);
    }
  });

  test("an overnight gig takes taps only on the day that shows its chip", async ({
    page,
    db,
  }) => {
    const gig = seed.gigs.upcomingClub;
    const [first, second] = [shiftIso(gig.date, 1), shiftIso(gig.date, 2)];
    await db.insert(gigs).values({
      bandId: seed.bands.nightOwls.id,
      title: "Overnight set",
      date: first,
      startsAt: new Date(`${first}T22:00:00Z`),
      endsAt: new Date(`${second}T02:00:00Z`),
      timeZone: "UTC",
    });
    await showGigDate(page, gig.id, gig.title);
    await expect(chipsIn(page, first)).toHaveCount(1);
    await tap(page, first, bottomRight);
    await expectOpen(page, "Overnight set");
    await showGigDate(page, gig.id, gig.title);
    await tap(page, second, bottomLeft);
    await expectCreate(page, second);
  });

  test("taps with a drawer open switch events and toggle the create drawer", async ({
    page,
  }) => {
    // Tall enough that the drawers leave the first weeks of the grid tappable.
    await page.setViewportSize({ width: 390, height: 2400 });
    const gig = seed.gigs.upcomingClub;
    const empty = shiftIso(gig.date, -1);
    await showGigDate(page, gig.id, gig.title);
    await tap(page, gig.date, bottom);
    const event = page.getByRole("dialog", { name: gig.title });
    await expect(event).toBeVisible();
    await tap(page, empty, bottom);
    await expect(page.getByTestId("split-viewport")).toBeVisible();
    await expect(event).toBeHidden();
    await tap(page, empty, bottom);
    await expect(page.getByTestId("split-viewport")).toHaveCount(0);
    await tap(page, empty, bottom);
    await expect(page.getByTestId("split-viewport")).toBeVisible();
    await tap(page, gig.date, bottom);
    await expect(event).toBeVisible();
    await expect(page.getByTestId("split-viewport")).toHaveCount(0);
  });

  test("swiping between months neither opens nor creates anything", async ({
    page,
    browserName,
  }) => {
    test.skip(
      browserName === "webkit",
      "WebKit cannot construct synthetic touches",
    );
    // Wide enough that a swipe can start and end inside one day cell.
    await page.setViewportSize({ width: 430, height: 844 });
    const gig = seed.gigs.upcomingClub;
    const title = page.getByTestId("calendar-title");
    for (const date of [gig.date, shiftIso(gig.date, 1)]) {
      await showGigDate(page, gig.id, gig.title);
      const cell = cellOf(page, date);
      const start = (await title.textContent())!;
      const width = (await cell.boundingBox())!.width;
      await swipeAcross(cell, -(width - 2));
      await expect(title).not.toHaveText(start);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(page).toHaveURL(/\/events$/);
    }
  });

  test("week view keeps its own taps, all-day strip included", async ({
    page,
  }) => {
    const gig = seed.gigs.tentative;
    await showGigDate(page, gig.id, gig.title);
    await showWeekOf(page, gig.date);
    const strip = calendar(page).locator(
      `[data-grid] .fc-timegrid .fc-daygrid-day[data-date="${gig.date}"]`,
    );
    const chip = strip.locator(".fc-event", { hasText: gig.title });
    await chip.scrollIntoViewIfNeeded();
    const cell = (await strip.boundingBox())!;
    const row = (await chip.boundingBox())!;
    await page.touchscreen.tap(cell.x + 1, row.y + row.height / 2);
    const pane = await pickSide(page, "gig");
    await expect(pane.getByLabel("Date", { exact: true })).toHaveValue(
      gig.date,
    );
  });
});
