import type { BandSeedResult } from "@greenroom/db";
import { SONGS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { apiAs } from "./library-helpers.js";
import {
  AVA,
  calendar,
  dayDrawer,
  eventIn,
  isoDay,
  pickSide,
  seedBandFrozen,
} from "./events-helpers.js";

let seed: BandSeedResult;

test.beforeEach(async ({ page, db, loginAs, testApi }) => {
  seed = await seedBandFrozen(page, db, testApi);
  await loginAs(AVA);
});

test("FAB creates a gig with just a title and date", async ({ page }) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "gig");
  await pane.getByLabel("Title").fill("Quick gig");
  await pane.getByLabel("Date", { exact: true }).fill(isoDay(2));
  await pane.getByRole("button", { name: "Create gig" }).click();
  await expect(page.getByTestId("split-viewport")).toBeHidden();
  await expect(page.getByRole("dialog", { name: "Quick gig" })).toBeVisible();
  await expect(page).toHaveURL(/\/gigs\/[a-z0-9-]+$/);
  await expect(eventIn(page, "Quick gig")).toBeVisible();
});

test("gig form requires a title and a date", async ({ page }) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "gig");
  await pane.getByRole("button", { name: "Create gig" }).click();
  await expect(pane.getByText("Give the gig a title.")).toBeVisible();
  await expect(pane.getByText("Pick a date.")).toBeVisible();
});

test("a gig ending before it starts rolls to the next day with an indicator", async ({
  page,
}) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "gig");
  await pane.getByLabel("Title").fill("Late gig");
  await pane.getByLabel("Date", { exact: true }).fill(isoDay(2));
  await pane.getByLabel("Start time").fill("23:00");
  await pane.getByLabel("End time").fill("23:00");
  await pane.getByRole("button", { name: "Create gig" }).click();
  await expect(
    pane.getByText("End time can't match the start time"),
  ).toBeVisible();
  await expect(pane.getByTestId("ends-next-day")).toHaveCount(0);
  await pane.getByLabel("End time").fill("01:00");
  await expect(pane.getByTestId("ends-next-day")).toBeVisible();
  await pane.getByRole("button", { name: "Create gig" }).click();
  await expect(page.getByRole("dialog", { name: "Late gig" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Late gig" })).toContainText(
    "11:00 PM - 1:00 AM",
  );
});

test("a load-in later than the start is flagged as the day before", async ({
  page,
}) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "gig");
  const note = pane.getByTestId("load-in-day-before");
  await pane.getByLabel("Title").fill("Midnight gig");
  await pane.getByLabel("Start time").fill("00:00");
  await pane.getByLabel("Load-in time").fill("23:00");
  await expect(note).toHaveText("Day before");
  await pane.getByLabel("Date", { exact: true }).fill(isoDay(2));
  await expect(note).toHaveText(/^Day before, [A-Z][a-z]{2} \d{1,2}$/);
  await pane.getByLabel("Load-in time").fill("00:00");
  await expect(note).toHaveCount(0);
  await pane.getByLabel("Load-in time").fill("23:00");
  await pane.getByRole("button", { name: "Create gig" }).click();
  const drawer = page.getByRole("dialog", { name: "Midnight gig" });
  await expect(drawer.getByTestId("gig-load-in-day-before")).toContainText(
    "Day before",
  );
});

test("clicking a day pre-fills the date", async ({ page }) => {
  await page.goto("/events");
  await expect(calendar(page).locator(".fc-event").first()).toBeVisible();
  // An empty cell keeps the click off seeded chips, whatever today's date is.
  const cell = calendar(page)
    .locator("td.fc-daygrid-day:not(:has(.fc-event))")
    .first();
  const date = await cell.getAttribute("data-date");
  await cell.click({ position: { x: 10, y: 60 } });
  // Below 640px the day opens its list first, which holds the add button.
  if (page.viewportSize()!.width < 640)
    await dayDrawer(page).getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "gig");
  await expect(pane.getByLabel("Date", { exact: true })).toHaveValue(date!);
});

test("clicking the same empty day again closes the create drawer", async ({
  page,
}) => {
  test.skip(page.viewportSize()!.width < 768, "desktop layout");
  await page.goto("/events");
  await expect(calendar(page).locator(".fc-event").first()).toBeVisible();
  const empty = calendar(page).locator(
    "td.fc-daygrid-day:not(:has(.fc-event))",
  );
  const first = empty.first();
  const second = empty.nth(1);
  const pos = { position: { x: 10, y: 60 } };
  const split = page.getByTestId("split-viewport");
  await first.click(pos);
  await expect(split).toBeVisible();
  await first.click(pos);
  await expect(split).toBeHidden();
  // Past the guard window that swallows the click following an outside-dismiss.
  await page.waitForTimeout(700);
  await first.click(pos);
  await expect(split).toBeVisible();
  await second.click(pos);
  await expect(page.locator("[data-vaul-drawer][data-exiting]")).toHaveCount(0);
  await expect(split).toBeVisible();
  const date = await second.getAttribute("data-date");
  const pane = await pickSide(page, "gig");
  await expect(pane.getByLabel("Date", { exact: true })).toHaveValue(date!);
});

test("tapping another day with a dirty create form asks before discarding", async ({
  page,
}) => {
  test.skip(page.viewportSize()!.width < 768, "desktop layout");
  await page.goto("/events");
  await expect(calendar(page).locator(".fc-event").first()).toBeVisible();
  const empty = calendar(page).locator(
    "td.fc-daygrid-day:not(:has(.fc-event))",
  );
  const pos = { position: { x: 10, y: 60 } };
  const first = empty.first();
  const second = empty.nth(1);
  await first.click(pos);
  let pane = await pickSide(page, "gig");
  await pane.getByLabel("Title").fill("Keep me");
  await second.click(pos);
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Discard changes?");
  await confirm.getByRole("button", { name: "Keep editing" }).click();
  await expect(pane.getByLabel("Title")).toHaveValue("Keep me");
  await second.click(pos);
  await page.getByRole("button", { name: "Discard" }).click();
  pane = await pickSide(page, "gig");
  await expect(pane.getByLabel("Title")).toHaveValue("");
  const date = await second.getAttribute("data-date");
  await expect(pane.getByLabel("Date", { exact: true })).toHaveValue(date!);
});

test("back arrow returns to the Practice | Gig split", async ({ page }) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  await pickSide(page, "practice");
  await expect(page.getByTestId("split-viewport")).toHaveAttribute(
    "data-view",
    "left",
  );
  await page.getByTestId("split-back").click();
  await expect(page.getByTestId("split-viewport")).toHaveAttribute(
    "data-view",
    "split",
  );
});

test("venue type-ahead fills the address from a suggestion", async ({
  page,
}) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "gig");
  const venue = pane.getByRole("combobox");
  await venue.fill("bowery");
  await expect(
    page.getByRole("option", { name: /Bowery Ballroom/ }),
  ).toBeVisible();
  await venue.press("ArrowDown");
  await venue.press("Enter");
  await expect(venue).toHaveValue("Bowery Ballroom");
  await expect(pane.getByText("6 Delancey St")).toBeVisible();
});

test("a recurring practice shows a summary and creates its occurrences", async ({
  page,
}) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "practice");
  await pane.getByLabel("Title").fill("Horn section");
  const start = `${isoDay(0).slice(0, 8)}03`;
  await pane.getByLabel("Date", { exact: true }).fill(start);
  await pane.getByLabel("Repeat", { exact: true }).selectOption("weekly");
  const days = pane.getByRole("group", { name: "Repeat on" });
  for (const d of ["Tue", "Thu"]) {
    const day = days.getByRole("button", { name: d });
    if ((await day.getAttribute("aria-pressed")) !== "true") await day.click();
  }
  await pane.getByLabel("Ends").selectOption("count");
  await pane.getByLabel("Number of occurrences").fill("4");
  await expect(pane.getByTestId("recurrence-summary")).toContainText(
    "Every week on",
  );
  await pane.getByRole("button", { name: "Create practice" }).click();
  await expect(page.getByTestId("split-viewport")).toBeHidden();
  await expect(
    page.getByRole("dialog", { name: "Horn section" }),
  ).toBeVisible();
  await expect(eventIn(page, "Horn section")).toHaveCount(4);
});

test("a practice ending before it starts rolls to the next day", async ({
  page,
}) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "practice");
  await pane.getByLabel("Title").fill("Late jam");
  await pane.getByLabel("Date", { exact: true }).fill(isoDay(2));
  await pane.getByLabel("Start time").fill("23:00");
  await pane.getByLabel("End time").fill("23:00");
  await pane.getByRole("button", { name: "Create practice" }).click();
  await expect(
    pane.getByText("End time can't match the start time"),
  ).toBeVisible();
  await pane.getByLabel("End time").fill("01:00");
  await expect(pane.getByTestId("ends-next-day")).toBeVisible();
  await pane.getByRole("button", { name: "Create practice" }).click();
  await expect(page.getByRole("dialog", { name: "Late jam" })).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Late jam" })).toContainText(
    "11:00 PM - 1:00 AM",
  );
});

const drawerClose = (page: import("@playwright/test").Page) =>
  page.locator("[data-vaul-drawer]").getByRole("button", { name: "Close" });

test("untouched drawer closes silently; dirty drawer asks to discard", async ({
  page,
}) => {
  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  await drawerClose(page).click();
  await expect(page.getByTestId("split-viewport")).toBeHidden();
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "gig");
  await pane.getByLabel("Title").fill("Half done");
  await drawerClose(page).click();
  const confirm = page.getByRole("alertdialog");
  await expect(confirm).toContainText("Discard changes?");
  await confirm.getByRole("button", { name: "Keep editing" }).click();
  await expect(pane.getByLabel("Title")).toHaveValue("Half done");
  await drawerClose(page).click();
  await page.getByRole("button", { name: "Discard" }).click();
  await expect(page.getByTestId("split-viewport")).toBeHidden();
  expect(seed.gigs.upcomingClub.id).toBeTruthy();
});

test("a new practice can start from a gig's setlist", async ({
  page,
  testApi,
}) => {
  const api = await apiAs(testApi, AVA);
  const bandId = seed.bands.nightOwls.id;
  const sl = await (
    await api.get(`/bands/${bandId}/gigs/${seed.gigs.pastBar.id}/setlist`)
  ).json();
  await api.put(`/bands/${bandId}/setlists/${sl.id}/items`, {
    data: { songIds: [SONGS.redLine.id] },
  });
  await api.dispose();

  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "practice");
  await pane.getByLabel("Title").fill("Setlist jam");
  await pane.getByLabel("Date", { exact: true }).fill(isoDay(3));
  await pane.getByLabel("Setlist (optional)").selectOption(sl.id);
  await pane.getByRole("button", { name: "Create practice" }).click();
  const dialog = page.getByRole("dialog", { name: "Setlist jam" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("setlist-row")).toHaveCount(1);
});

test("a new practice can copy the setlist of an upcoming gig", async ({
  page,
  testApi,
}) => {
  const api = await apiAs(testApi, AVA);
  const bandId = seed.bands.nightOwls.id;
  const sl = await (
    await api.get(`/bands/${bandId}/gigs/${seed.gigs.upcomingClub.id}/setlist`)
  ).json();
  await api.dispose();

  await page.goto("/events");
  await page.getByRole("button", { name: "Add event" }).click();
  const pane = await pickSide(page, "practice");
  await pane.getByLabel("Title").fill("Dress rehearsal");
  await pane.getByLabel("Date", { exact: true }).fill(isoDay(3));
  await pane.getByLabel("Setlist (optional)").selectOption(sl.id);
  await pane.getByRole("button", { name: "Create practice" }).click();
  const dialog = page.getByRole("dialog", { name: "Dress rehearsal" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId("setlist-row")).toHaveCount(5);
});
