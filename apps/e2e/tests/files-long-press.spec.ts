import type { BandSeedResult } from "@greenroom/db";
import { USERS } from "@greenroom/db";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { BAND } from "./api-media-helpers.js";
import { seedGigMedia, type MediaSeed } from "./media-gallery-helpers.js";

// Route stubs cannot intercept requests from a page controlled by the service worker (WebKit).
test.use({ serviceWorkers: "block" });

let seed: BandSeedResult;
let m: MediaSeed;

const row = (page: Page, name: string) =>
  page.locator(`[data-testid="file-row"][data-name="${name}"]:visible`);
const bar = (page: Page) => page.getByTestId("selection-bar");

/** Dispatches a touch pointer event, which behaves the same on desktop and mobile projects. */
const touch = (el: Locator, type: string, id: number, dx = 0, dy = 0) =>
  el.dispatchEvent(type, {
    pointerType: "touch",
    pointerId: id,
    isPrimary: id === 1,
    clientX: 100 + dx,
    clientY: 100 + dy,
  });

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png"] });
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  const rootId: string = root.folder.id;
  await m.fake.external({
    action: "folder",
    name: "Rehearsal Notes",
    parentId: rootId,
  });
  await m.fake.external({
    action: "add",
    name: "chart.txt",
    parentId: rootId,
    mimeType: "text/plain",
    content: "chart",
  });
});

test("long press on a file enters select mode with it selected", async ({
  page,
}) => {
  await page.goto("/files");
  const chart = row(page, "chart.txt");
  await touch(chart, "pointerdown", 1);
  await expect(chart).toHaveAttribute("data-selected", "true");
  await expect(bar(page)).toBeVisible();
  await expect(bar(page)).toContainText("1");
  await touch(chart, "pointerup", 1);
  // The press stays selected and the release does not toggle or open anything.
  await expect(chart).toHaveAttribute("data-selected", "true");
  await expect(page).toHaveURL(/\/files$/);
});

test("long press on a folder selects it instead of opening it", async ({
  page,
}) => {
  await page.goto("/files");
  const folder = row(page, "Rehearsal Notes");
  await touch(folder, "pointerdown", 1);
  await expect(folder).toHaveAttribute("data-selected", "true");
  await touch(folder, "pointerup", 1);
  await expect(page).toHaveURL(/\/files$/);
});

test("a short tap, movement, a second finger or pointercancel do not select", async ({
  page,
}) => {
  await page.goto("/files");
  const chart = row(page, "chart.txt");
  const sel = page.getByRole("button", { name: "Select items" });
  // Each gesture is dispatched in one task so a slow round trip cannot outlast the hold time.
  const gesture = (steps: [string, number, number?, number?][]) =>
    chart.evaluate((el, list) => {
      for (const [type, id, dx = 0, dy = 0] of list)
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            pointerType: "touch",
            pointerId: id,
            clientX: 100 + dx,
            clientY: 100 + dy,
          }),
        );
    }, steps);
  // Wait past the hold time after each gesture so a missed cancel would have fired.
  const settle = () => page.waitForTimeout(800);

  await gesture([
    ["pointerdown", 1],
    ["pointerup", 1],
  ]);
  await settle();
  await expect(sel).toHaveAttribute("aria-pressed", "false");

  await gesture([
    ["pointerdown", 1],
    ["pointermove", 1, 0, 30],
  ]);
  await settle();
  await gesture([["pointerup", 1]]);
  await expect(sel).toHaveAttribute("aria-pressed", "false");

  await gesture([
    ["pointerdown", 1],
    ["pointerdown", 2],
  ]);
  await settle();
  await gesture([
    ["pointerup", 1],
    ["pointerup", 2],
  ]);
  await expect(sel).toHaveAttribute("aria-pressed", "false");

  await gesture([
    ["pointerdown", 1],
    ["pointercancel", 1],
  ]);
  await settle();
  await expect(sel).toHaveAttribute("aria-pressed", "false");
});

test("a mouse press never starts select mode", async ({ page }) => {
  await page.goto("/files");
  const chart = row(page, "chart.txt");
  await chart.dispatchEvent("pointerdown", {
    pointerType: "mouse",
    pointerId: 1,
    clientX: 100,
    clientY: 100,
  });
  await page.waitForTimeout(800);
  await expect(
    page.getByRole("button", { name: "Select items" }),
  ).toHaveAttribute("aria-pressed", "false");
});
