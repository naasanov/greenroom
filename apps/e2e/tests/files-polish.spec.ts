import type { BandSeedResult } from "@greenroom/db";
import { SONGS, USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { BAND } from "./api-media-helpers.js";
import { seedGigMedia, type MediaSeed } from "./media-gallery-helpers.js";

let seed: BandSeedResult;
let m: MediaSeed;
let rootId: string;
let chartId: string;

const row = (page: Page, name: string) =>
  page.locator(`[data-testid="file-row"][data-name="${name}"]:visible`);
const tile = (page: Page, name: string) =>
  page.locator(`[data-testid="file-tile"][data-name="${name}"]:visible`);

async function openMenu(page: Page, name: string) {
  const trigger = page.getByRole("button", { name: `Actions for ${name}` });
  await trigger.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await trigger.click();
}

const parentOf = async (name: string) => (await m.fake.byName(name))?.parentId;

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png"] });
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  rootId = root.folder.id;
  await m.fake.external({
    action: "folder",
    name: "Rehearsal Notes",
    parentId: rootId,
  });
  const chart = await m.fake.external({
    action: "add",
    name: "chart.txt",
    parentId: rootId,
    mimeType: "text/plain",
    content: "chart",
  });
  chartId = chart.id;
});

test("the item menu has no Open entry but keeps Open in Drive", async ({
  page,
}) => {
  await page.goto("/files");
  for (const name of ["chart.txt", "Rehearsal Notes"]) {
    await openMenu(page, name);
    await expect(
      page.getByRole("menuitem", { name: "Open in Drive" }),
    ).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Open", exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
  }
  // Activating the row still opens the file.
  await page.getByRole("button", { name: "Open chart.txt" }).click();
  await expect(page.getByTestId("file-viewer")).toBeVisible();
});

for (const [label, density] of [
  ["Large previews", "grid"],
  ["Compact previews", "compact"],
] as const) {
  test(`${label} show a music-note icon with a song popover`, async ({
    page,
  }) => {
    const put = await m.ava.put(`/bands/${BAND}/files/items/${chartId}/songs`, {
      data: { songIds: [SONGS.skyline.id] },
    });
    expect(put.status()).toBe(200);
    await page.goto("/files");
    await page.getByRole("radio", { name: label }).click();
    await expect(page.getByTestId("files-grid")).toHaveAttribute(
      "data-density",
      density,
    );

    const card = tile(page, "chart.txt");
    await expect(card.getByTestId("file-song-chip")).toHaveCount(0);
    const mark = card.getByTestId("file-song-link");
    await expect(mark).toHaveAccessibleName(/Linked to Skyline Drive/);
    await expect(
      tile(page, "Rehearsal Notes").getByTestId("file-song-link"),
    ).toHaveCount(0);

    const popover = page.getByTestId("file-song-popover");
    await expect(popover).toHaveCount(0);
    await mark.hover();
    await expect(popover).toContainText("Skyline Drive");
    await page.mouse.move(5, 5);
    await expect(popover).toHaveCount(0);

    // Keyboard and touch taps toggle it.
    await mark.focus();
    await page.keyboard.press("Enter");
    await expect(popover).toContainText("Skyline Drive");
    await page.keyboard.press("Escape");
    await expect(popover).toHaveCount(0);
  });
}

test("list view keeps its song chip", async ({ page }) => {
  await m.ava.put(`/bands/${BAND}/files/items/${chartId}/songs`, {
    data: { songIds: [SONGS.skyline.id] },
  });
  await page.goto("/files");
  await expect(row(page, "chart.txt").getByTestId("file-song-chip")).toHaveText(
    "Skyline Drive",
  );
});

test("the drag overlay is centered on the cursor", async ({
  page,
  isMobile,
}) => {
  test.skip(!!isMobile, "Drag is mouse-only; touch uses the Move drawer");
  await page.goto("/files");
  await expect(row(page, "chart.txt")).toBeVisible();
  const from = (await row(page, "chart.txt").boundingBox())!;
  const startX = from.x + 40;
  const startY = from.y + from.height / 2;
  await page.mouse.move(startX, startY);
  await page.mouse.down();
  await page.mouse.move(startX + 120, startY + 30, { steps: 6 });
  const overlay = page.getByTestId("files-drag-overlay");
  await expect(overlay).toBeVisible();
  await page.mouse.move(startX + 200, startY + 60, { steps: 4 });
  // Half-pixel rounding of the pill's width allows one pixel of slack.
  await expect
    .poll(async () => {
      const box = (await overlay.boundingBox())!;
      return Math.max(
        Math.abs(box.x + box.width / 2 - (startX + 200)),
        Math.abs(box.y + box.height / 2 - (startY + 60)),
      );
    })
    .toBeLessThanOrEqual(1);
  await page.mouse.up();
});

test.describe("Profile photos is protected", () => {
  test("no Move, no drag handle, and it is not a drop target", async ({
    page,
    isMobile,
  }) => {
    await page.goto("/files");
    await openMenu(page, "Profile photos");
    await expect(
      page.getByRole("menuitem", { name: "Move to folder" }),
    ).toHaveCount(0);
    await expect(
      page.getByRole("menuitem", { name: "Move to trash" }),
    ).toBeEnabled();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // Other folders still offer Move, and the picker leaves Profile photos out.
    await openMenu(page, "chart.txt");
    await page.getByRole("menuitem", { name: "Move to folder" }).click();
    const picker = page.getByRole("dialog", { name: "Move to folder" });
    await expect(
      picker.getByRole("button", { name: "Open Rehearsal Notes" }),
    ).toBeVisible();
    await expect(
      picker.getByRole("button", { name: "Open Profile photos" }),
    ).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(picker).toHaveCount(0);

    test.skip(!!isMobile, "Drag is mouse-only; touch uses the Move drawer");
    await expect(row(page, "Profile photos")).toBeVisible();
    await expect(row(page, "Rehearsal Notes")).toBeVisible();
    await expect(row(page, "chart.txt")).toBeVisible();
    const photos = (await row(page, "Profile photos").boundingBox())!;
    const notes = (await row(page, "Rehearsal Notes").boundingBox())!;
    const chart = (await row(page, "chart.txt").boundingBox())!;

    // Dragging Profile photos starts nothing.
    await page.mouse.move(photos.x + 40, photos.y + photos.height / 2);
    await page.mouse.down();
    await page.mouse.move(photos.x + 160, photos.y + photos.height / 2 + 4, {
      steps: 5,
    });
    await page.mouse.move(notes.x + 120, notes.y + notes.height / 2, {
      steps: 8,
    });
    await expect(page.getByTestId("files-drag-overlay")).toHaveCount(0);
    await page.mouse.up();
    await expect(row(page, "Profile photos")).toBeVisible();

    // Dropping a file on Profile photos does not highlight or move it.
    await page.mouse.move(chart.x + 40, chart.y + chart.height / 2);
    await page.mouse.down();
    await page.mouse.move(chart.x + 160, chart.y + chart.height / 2 - 6, {
      steps: 5,
    });
    await page.mouse.move(photos.x + 120, photos.y + photos.height / 2, {
      steps: 8,
    });
    await expect(page.getByTestId("files-drag-overlay")).toBeVisible();
    await expect(row(page, "Profile photos")).not.toHaveAttribute(
      "data-move-over",
      "true",
    );
    await page.mouse.up();
    // A move would be a PATCH after the drop; give it time to land, then assert nothing changed.
    await page.waitForTimeout(1000);
    await expect(page.getByTestId("files-toast")).toHaveCount(0);
    await expect(row(page, "chart.txt")).toBeVisible();
    await expect.poll(() => parentOf("chart.txt")).toBe(rootId);
  });

  test("dragging a file selected with Profile photos moves only the file", async ({
    page,
    isMobile,
  }) => {
    test.skip(!!isMobile, "Drag is mouse-only; touch uses the Move drawer");
    await page.goto("/files");
    await page.getByRole("button", { name: "Select items" }).click();
    await page.getByRole("button", { name: "Select Profile photos" }).click();
    await page.getByRole("button", { name: "Select chart.txt" }).click();
    await expect(
      page.getByTestId("selection-bar").getByTestId("selection-count"),
    ).toHaveText("2");
    const from = (await row(page, "chart.txt").boundingBox())!;
    const to = (await row(page, "Rehearsal Notes").boundingBox())!;
    await page.mouse.move(from.x + 120, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 140, from.y + from.height / 2 - 10, {
      steps: 4,
    });
    await expect(page.getByTestId("files-drag-overlay")).toBeVisible();
    await page.mouse.move(to.x + 120, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    const notes = (await m.fake.byName("Rehearsal Notes"))!;
    await expect.poll(() => parentOf("chart.txt")).toBe(notes.id);
    await expect.poll(() => parentOf("Profile photos")).toBe(rootId);
    await expect(page.getByTestId("files-toast")).toHaveText(
      'Moved "chart.txt" to "Rehearsal Notes"',
    );
  });

  test("an empty Profile photos can be trashed from the menu", async ({
    page,
  }) => {
    await page.goto("/files");
    await openMenu(page, "Profile photos");
    await page.getByRole("menuitem", { name: "Move to trash" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Move to trash" })
      .click();
    await expect(row(page, "Profile photos")).toHaveCount(0);
    await expect
      .poll(async () => (await m.fake.byName("Profile photos"))?.trashed)
      .toBe(true);
  });

  test("an empty Profile photos can be selected and bulk trashed", async ({
    page,
  }) => {
    await page.goto("/files");
    await page.getByRole("button", { name: "Select items" }).click();
    await page.getByRole("button", { name: "Select Profile photos" }).click();
    await expect(row(page, "Profile photos")).toHaveAttribute(
      "data-selected",
      "true",
    );
    const bar = page.getByTestId("selection-bar");
    await expect(bar.getByTestId("selection-count")).toHaveText("1");
    // Moving is the one bulk action Profile photos refuses.
    await bar.getByRole("button", { name: "More actions" }).click();
    await expect(
      page.getByRole("menuitem", { name: "Move to folder" }),
    ).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);
    await bar.getByRole("button", { name: "Move to trash" }).click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Move to trash" })
      .click();
    await expect(row(page, "Profile photos")).toHaveCount(0);
    await expect
      .poll(async () => (await m.fake.byName("Profile photos"))?.trashed)
      .toBe(true);
  });

  test("a Profile photos holding a photo names its own rule when trashed", async ({
    page,
  }) => {
    await expect
      .poll(async () => (await m.fake.byName("Profile photos"))?.id)
      .toBeTruthy();
    const photos = (await m.fake.byName("Profile photos"))!;
    await m.fake.external({
      action: "add",
      name: "avatar.png",
      parentId: photos.id,
      mimeType: "image/png",
      content: "png",
    });
    await page.goto("/files");
    await page.getByRole("button", { name: "Select items" }).click();
    await page.getByRole("button", { name: "Select Profile photos" }).click();
    await page
      .getByTestId("selection-bar")
      .getByRole("button", { name: "Move to trash" })
      .click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Move to trash" })
      .click();
    await expect(page.getByTestId("files-toast")).toHaveText(
      "Profile photos can only be moved to trash while it is empty.",
    );
    await expect(row(page, "Profile photos")).toBeVisible();
  });
});

test("a gig folder cannot be selected and shows the gig hint", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("link", { name: "Open Gigs" }).click();
  await expect(row(page, m.gigTitle)).toBeVisible();
  await page.getByRole("button", { name: "Select items" }).click();
  await page.getByRole("button", { name: `Select ${m.gigTitle}` }).click();
  await expect(page.getByTestId("files-toast")).toHaveText(
    "Delete the gig to remove its folder",
  );
  await expect(row(page, m.gigTitle)).toHaveAttribute("data-selected", "false");
});
