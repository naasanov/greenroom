import type { BandSeedResult, Database } from "@greenroom/db";
import { USERS, memberships, users } from "@greenroom/db";
import { and, eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import {
  AVA,
  FIXED_NOW,
  isoDay,
  pickSide,
  seedBandFrozen,
} from "./events-helpers.js";

let seed: BandSeedResult;

test.beforeEach(async ({ page, db, loginAs, testApi }) => {
  seed = await seedBandFrozen(page, db, testApi);
  await loginAs(AVA);
});

const bannerKey = (seed: BandSeedResult) =>
  `greenroom:calendar-invites-banner:${USERS.ava.id}:${seed.bands.nightOwls.id}`;

async function openDialog(page: import("@playwright/test").Page) {
  await page.goto("/events");
  await page
    .getByRole("button", { name: "Add to your calendar" })
    .first()
    .click();
  const dialog = page.getByTestId("calendar-invites-dialog");
  await expect(dialog).toBeVisible({ timeout: 40_000 });
  return dialog;
}

const stored = (db: Database) => async () =>
  (await db.select().from(users).where(eq(users.id, USERS.ava.id)))[0];

test("a fresh member sees the two-option choice, with invites off", async ({
  page,
  db,
}) => {
  await page.goto("/events");
  const action = page.getByTestId("add-to-calendar");
  await expect(action).toBeVisible({ timeout: 40_000 });
  await expect(action).toHaveAttribute("aria-label", "Add to your calendar");
  await action.click();
  const dialog = page.getByTestId("calendar-invites-dialog");
  await expect(dialog.getByTestId("calendar-choice-email")).toContainText(
    "RSVPs flow back",
  );
  await expect(dialog.getByTestId("calendar-choice-feed")).toContainText(
    "read-only",
  );
  await expect(dialog.getByTestId("calendar-feed-url")).toHaveCount(0);
  await expect(dialog.getByTestId("calendar-back")).toHaveCount(0);
  expect((await stored(db)())?.calendarInvitesEnabled).toBe(false);
});

test("the subscribe path shows the feed and instructions, and Back returns to the choice", async ({
  page,
  isMobile,
}) => {
  const dialog = await openDialog(page);
  await dialog.getByTestId("calendar-choice-feed").click();
  await expect(dialog.getByTestId("calendar-feed-url")).toHaveValue(
    /\/public\/calendar-feed\/[0-9a-f]{64}\.ics$/,
  );
  await expect(dialog.getByTestId("calendar-feed-copy")).toBeVisible();
  if (isMobile) {
    await expect(dialog.getByTestId("calendar-feed-webcal")).toHaveAttribute(
      "href",
      /^webcal:\/\/.*\.ics$/,
    );
  } else {
    await expect(dialog.getByTestId("calendar-feed-webcal")).toHaveCount(0);
  }
  await expect(dialog.getByText("Other calendars")).toBeVisible({ timeout: 40_000 });
  await expect(dialog.getByText("Subscribe from web")).toBeVisible({ timeout: 40_000 });
  await expect(dialog.getByText("New Calendar Subscription")).toBeVisible({ timeout: 40_000 });
  await dialog.getByTestId("calendar-back").click();
  await expect(dialog.getByTestId("calendar-choice-email")).toBeVisible({ timeout: 40_000 });

  // The subscribe link is remembered, so reopening lands on its step.
  await page.keyboard.press("Escape");
  await page.getByTestId("add-to-calendar").click();
  await expect(
    page
      .getByTestId("calendar-invites-dialog")
      .getByTestId("calendar-feed-url"),
  ).toBeVisible({ timeout: 40_000 });
  await page.goto("/settings?tab=connections");
  await expect(page.getByTestId("calendar-invites-status")).toHaveText(
    "Subscribe link",
  );
});

test("Settings opens the chooser first, even with the subscribe link in use", async ({
  page,
}) => {
  const dialog = await openDialog(page);
  await dialog.getByTestId("calendar-choice-feed").click();
  await expect(dialog.getByTestId("calendar-feed-url")).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press("Escape");
  await page.goto("/settings?tab=connections");
  await page.getByTestId("calendar-invites-open").click();
  const settings = page.getByTestId("calendar-invites-dialog");
  await expect(settings.getByTestId("calendar-choice-email")).toBeVisible({ timeout: 40_000 });
  await expect(settings.getByTestId("calendar-choice-feed")).toBeVisible();
  await expect(settings.getByTestId("calendar-feed-url")).toHaveCount(0);
  await settings.getByTestId("calendar-choice-feed").click();
  await expect(settings.getByTestId("calendar-feed-url")).toBeVisible({ timeout: 40_000 });
});

test("the dialog is reachable at phone width", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openDialog(page);
  await dialog.getByTestId("calendar-choice-feed").click();
  const box = await dialog.boundingBox();
  expect(box!.x).toBeGreaterThanOrEqual(0);
  expect(box!.x + box!.width).toBeLessThanOrEqual(390);
  await expect(
    dialog.getByRole("button", { name: "Reset link" }),
  ).toBeVisible({ timeout: 40_000 });
});

test("email invites turn on with an optional address and can be turned off", async ({
  page,
  db,
}) => {
  const dialog = await openDialog(page);
  await dialog.getByTestId("calendar-choice-email").click();
  await expect(dialog.getByTestId("calendar-account-email")).toHaveText(
    USERS.ava.email,
  );
  await dialog
    .getByLabel("Use a different email (optional)")
    .fill("ava@outlook.test");
  await dialog.getByTestId("calendar-invites-save").click();
  // The API writes the enabled flag and the address in two statements, so wait on both.
  await expect
    .poll(async () => {
      const u = await stored(db)();
      return [u?.calendarInvitesEnabled, u?.calendarEmail];
    })
    .toEqual([true, "ava@outlook.test"]);
  await expect(dialog.getByTestId("calendar-invites-on")).toBeVisible({ timeout: 40_000 });

  // With invites on, reopening lands on the email step; Back switches methods.
  await page.reload();
  await page.getByTestId("add-to-calendar").click();
  const again = page.getByTestId("calendar-invites-dialog");
  await expect(again.getByTestId("calendar-invites-on")).toBeVisible({ timeout: 40_000 });
  await again.getByTestId("calendar-back").click();
  await expect(again.getByTestId("calendar-choice-feed")).toBeVisible({ timeout: 40_000 });
  await again.getByTestId("calendar-choice-email").click();

  await page.keyboard.press("Escape");
  await page.goto("/settings?tab=connections");
  await expect(page.getByTestId("calendar-invites-status")).toHaveText(
    "Email invites",
  );
  await page.getByTestId("calendar-invites-open").click();
  const settingsDialog = page.getByTestId("calendar-invites-dialog");
  await expect(settingsDialog.getByTestId("calendar-choice-email")).toBeVisible({ timeout: 40_000 });
  await settingsDialog.getByTestId("calendar-choice-email").click();
  await page.getByTestId("calendar-invites-off").click();
  await expect
    .poll(async () => (await stored(db)())?.calendarInvitesEnabled)
    .toBe(false);
  await expect(page.getByTestId("calendar-invites-status")).toHaveText("Off");
});

test("the feed link can be copied and reset", async ({ page, db }) => {
  await page.addInitScript(() => {
    (window as unknown as { copied: string[] }).copied = [];
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (t: string) => {
          (window as unknown as { copied: string[] }).copied.push(t);
        },
      },
    });
  });
  const dialog = await openDialog(page);
  await dialog.getByTestId("calendar-choice-feed").click();
  const field = dialog.getByTestId("calendar-feed-url");
  await expect(field).toHaveValue(/calendar-feed\//);
  const before = await field.inputValue();

  await dialog.getByRole("button", { name: "Copy link" }).click();
  await expect(dialog.getByRole("button", { name: "Copied" })).toBeVisible({ timeout: 40_000 });
  expect(
    await page.evaluate(
      () => (window as unknown as { copied: string[] }).copied,
    ),
  ).toEqual([before]);

  await dialog.getByRole("button", { name: "Reset link" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Reset link" })
    .click();
  await expect(field).not.toHaveValue(before);
  const after = await field.inputValue();
  const [row] = await db
    .select()
    .from(memberships)
    .where(
      and(
        eq(memberships.userId, USERS.ava.id),
        eq(memberships.bandId, seed.bands.nightOwls.id),
      ),
    );
  expect(after).toContain(row!.calendarFeedToken);
  expect(before).not.toContain(row!.calendarFeedToken);
});

test("the banner shows for a fresh member and hides for a week once dismissed", async ({
  page,
}) => {
  await page.goto("/events");
  const banner = page.getByTestId("calendar-banner");
  await expect(banner).toBeVisible({ timeout: 30_000 });
  await expect(banner).toContainText(
    "Get gigs and practices in your calendar",
  );
  await expect(banner).not.toContainText("Google");
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toBeHidden({ timeout: 40_000 });
  await page.reload();
  await expect(page.getByTestId("events-tab")).toBeVisible({ timeout: 40_000 });
  await expect(banner).toBeHidden({ timeout: 40_000 });

  const key = bannerKey(seed);
  const eightDays = FIXED_NOW.getTime() - 8 * 24 * 60 * 60 * 1000;
  await page.evaluate(
    ([k, t]) => localStorage.setItem(k, JSON.stringify({ dismissedAt: t })),
    [key, eightDays] as const,
  );
  await page.reload();
  await expect(banner).toBeVisible({ timeout: 40_000 });
});

test("opening the dialog from the banner hides it for good", async ({
  page,
}) => {
  await page.goto("/events");
  const banner = page.getByTestId("calendar-banner");
  await banner.getByRole("button", { name: "Add to your calendar" }).click();
  await expect(page.getByTestId("calendar-invites-dialog")).toBeVisible({ timeout: 40_000 });
  await page.keyboard.press("Escape");
  await expect(banner).toBeHidden({ timeout: 40_000 });
  await page.reload();
  await expect(page.getByTestId("events-tab")).toBeVisible({ timeout: 40_000 });
  await expect(banner).toBeHidden({ timeout: 40_000 });
});

test("the first event a member creates shows a one-time nudge", async ({
  page,
}) => {
  await page.goto("/events");
  const create = async (title: string) => {
    await page.getByRole("button", { name: "Add event" }).click();
    const pane = await pickSide(page, "gig");
    await pane.getByLabel("Title").fill(title);
    await pane.getByLabel("Date", { exact: true }).fill(isoDay(3));
    await pane.getByRole("button", { name: "Create gig" }).click();
    await expect(page.getByRole("dialog", { name: title })).toBeVisible({ timeout: 40_000 });
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: title })).toBeHidden({ timeout: 40_000 });
  };
  await create("First gig");
  const nudge = page.getByTestId("calendar-nudge");
  await expect(nudge).toBeVisible({ timeout: 40_000 });
  await nudge.getByRole("button", { name: "Dismiss" }).click();
  await expect(nudge).toBeHidden({ timeout: 40_000 });
  await create("Second gig");
  await expect(nudge).toBeHidden({ timeout: 40_000 });
});
