import type { BandSeedResult } from "@greenroom/db";
import { SONGS, USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { BAND } from "./api-media-helpers.js";
import { seedGigMedia, type MediaSeed } from "./media-gallery-helpers.js";

// Route stubs cannot intercept requests from a page controlled by the service worker (WebKit).
test.use({ serviceWorkers: "block" });

let seed: BandSeedResult;
let m: MediaSeed;
let rootId: string;
let notesId: string;
let oldTakesId: string;

const row = (page: Page, name: string) =>
  page.locator(`[data-testid="file-row"][data-name="${name}"]:visible`);
const bar = (page: Page) => page.getByTestId("selection-bar");
const drawer = (page: Page) =>
  page.getByRole("dialog", { name: "Move to folder" });
const GDOC = "application/vnd.google-apps.document";

async function openMenu(page: Page, name: string) {
  const trigger = page.getByRole("button", { name: `Actions for ${name}` });
  await trigger.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await trigger.click();
}

async function select(page: Page, ...names: string[]) {
  await page.getByRole("button", { name: "Select items" }).click();
  for (const n of names)
    await page.getByRole("button", { name: `Select ${n}` }).click();
}

const parentOf = async (name: string) => (await m.fake.byName(name))?.parentId;

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png"] });
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  rootId = root.folder.id;
  notesId = (
    await m.fake.external({
      action: "folder",
      name: "Rehearsal Notes",
      parentId: rootId,
    })
  ).id;
  oldTakesId = (
    await m.fake.external({
      action: "folder",
      name: "Old Takes",
      parentId: notesId,
    })
  ).id;
  await m.fake.external({
    action: "add",
    name: "take1.txt",
    parentId: notesId,
    content: "t1",
  });
  await m.fake.external({
    action: "add",
    name: "stage-plot.png",
    parentId: rootId,
    mimeType: "image/png",
    content: "png",
  });
  await m.fake.external({
    action: "add",
    name: "chart.txt",
    parentId: rootId,
    mimeType: "text/plain",
    content: "chart",
  });
});

test.describe("download", () => {
  test("one selected file downloads directly", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "WebKit emits no download event");
    await page.goto("/files");
    await select(page, "chart.txt");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      bar(page).getByRole("button", { name: "Download" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("chart.txt");
    await expect(page.getByTestId("files-toast")).toHaveCount(0);
  });

  test("several items and a folder download as one zip", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "WebKit emits no download event");
    await page.goto("/files");
    await select(page, "chart.txt", "Rehearsal Notes");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      bar(page).getByRole("button", { name: "Download" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(
      /^greenroom-files-\d{4}-\d{2}-\d{2}\.zip$/,
    );
    await expect(page.getByTestId("files-toast")).toHaveText(
      "Downloading 2 files as a zip.",
    );
  });

  test("a folder's menu downloads it as a zip named after it", async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== "chromium", "WebKit emits no download event");
    await page.goto("/files");
    await openMenu(page, "Rehearsal Notes");
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("menuitem", { name: "Download" }).click(),
    ]);
    expect(download.suggestedFilename()).toBe("rehearsal-notes.zip");
  });

  test("Google documents are skipped and the toast says so", async ({
    page,
    browserName,
  }) => {
    await m.fake.external({
      action: "add",
      name: "Setlist doc",
      parentId: rootId,
      mimeType: GDOC,
      content: "doc",
    });
    await page.goto("/files");
    await select(page, "Setlist doc");
    await bar(page).getByRole("button", { name: "Download" }).click();
    await expect(page.getByTestId("files-toast")).toHaveText(
      "Google documents can't be downloaded here. Open it in Drive instead.",
    );
    // WebKit navigates for a single-file download, which outlives the toast.
    if (browserName !== "chromium") return;
    await page.getByRole("button", { name: "Select chart.txt" }).click();
    await bar(page).getByRole("button", { name: "Download" }).click();
    await expect(page.getByTestId("files-toast")).toHaveText(
      "1 Google document was skipped. Open it in Drive instead.",
    );
  });

  test("a folder with nothing to download says so instead of starting one", async ({
    page,
  }) => {
    await m.fake.external({
      action: "trash",
      fileId: (await m.fake.byName("take1.txt"))!.id,
    });
    await page.goto("/files");
    await openMenu(page, "Rehearsal Notes");
    await page.getByRole("menuitem", { name: "Download" }).click();
    await expect(page.getByTestId("files-toast")).toHaveText(
      "There is nothing to download in the selection.",
    );
  });
});

test.describe("move", () => {
  test("the selection bar moves several items through the folder picker", async ({
    page,
  }) => {
    await m.ava.put(
      `/bands/${BAND}/files/items/${(await m.fake.byName("chart.txt"))!.id}/songs`,
      { data: { songIds: [SONGS.skyline.id] } },
    );
    await page.goto("/files");
    await select(page, "chart.txt", "stage-plot.png");
    await bar(page).getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Move to folder" }).click();
    const dialog = drawer(page);
    await expect(dialog).toBeVisible();
    // Gig folders and the gigs root are not offered; the current folder is not a destination.
    await expect(
      dialog.getByRole("button", { name: "Open Rehearsal Notes" }),
    ).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Open Gigs" })).toHaveCount(
      0,
    );
    await expect(
      dialog.getByRole("button", { name: "Already here" }),
    ).toBeDisabled();
    await dialog.getByRole("button", { name: "Open Rehearsal Notes" }).click();
    await dialog.getByRole("button", { name: "Move here" }).click();
    await expect(page.getByTestId("files-toast")).toHaveText(
      'Moved 2 items to "Rehearsal Notes"',
    );
    await expect(drawer(page)).toHaveCount(0);
    await expect(row(page, "chart.txt")).toHaveCount(0);
    await expect(bar(page)).toHaveAttribute("data-visible", "false");
    await expect
      .poll(async () => [
        await parentOf("chart.txt"),
        await parentOf("stage-plot.png"),
      ])
      .toEqual([notesId, notesId]);

    // The song link is by Drive id, so it is still on the file in its new folder.
    await page.getByRole("link", { name: "Open Rehearsal Notes" }).click();
    await expect(
      row(page, "chart.txt").getByTestId("file-song-chip"),
    ).toHaveText("Skyline Drive");
  });

  test("the item menu moves one item, navigating into nested folders", async ({
    page,
  }) => {
    await page.goto("/files");
    await openMenu(page, "chart.txt");
    await page.getByRole("menuitem", { name: "Move to folder" }).click();
    const dialog = drawer(page);
    await dialog.getByRole("button", { name: "Open Rehearsal Notes" }).click();
    await dialog.getByRole("button", { name: "Open Old Takes" }).click();
    await expect(
      dialog.getByRole("navigation", { name: "Destination path" }),
    ).toContainText("Old Takes");
    await dialog.getByRole("button", { name: "Move here" }).click();
    await expect(page.getByTestId("files-toast")).toHaveText(
      'Moved "chart.txt" to "Old Takes"',
    );
    await expect(row(page, "chart.txt")).toHaveCount(0);
    await expect.poll(async () => parentOf("chart.txt")).toBe(oldTakesId);
  });

  test("moving gig media out of its folder is refused in the drawer", async ({
    page,
  }) => {
    await page.goto(`/files/${m.gigFolderId}`);
    await openMenu(page, "u1.png");
    await page.getByRole("menuitem", { name: "Move to folder" }).click();
    const dialog = drawer(page);
    await dialog.getByRole("button", { name: "Files", exact: true }).click();
    await dialog.getByRole("button", { name: "Move here" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "Gig media is moved from the gig's media page.",
    );
    await expect.poll(() => parentOf("u1.png")).toBe(m.gigFolderId);
  });

  test("locked folders have no Move action", async ({ page }) => {
    await page.goto("/files");
    await openMenu(page, "Gigs");
    await expect(page.getByRole("menuitem", { name: "Rename" })).toBeVisible();
    await expect(
      page.getByRole("menuitem", { name: "Move to folder" }),
    ).toHaveCount(0);
  });

  test("dragging a file onto a folder row moves it", async ({
    page,
    isMobile,
  }) => {
    test.skip(!!isMobile, "Drag is mouse-only; touch uses the Move drawer");
    await page.goto("/files");
    const from = (await row(page, "chart.txt").boundingBox())!;
    const to = (await row(page, "Rehearsal Notes").boundingBox())!;
    await page.mouse.move(from.x + 120, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 140, from.y + from.height / 2 - 10, {
      steps: 4,
    });
    await page.mouse.move(to.x + 120, to.y + to.height / 2, { steps: 8 });
    await expect(row(page, "Rehearsal Notes")).toHaveAttribute(
      "data-move-over",
      "true",
    );
    await page.mouse.up();
    await expect(page.getByTestId("files-toast")).toHaveText(
      'Moved "chart.txt" to "Rehearsal Notes"',
    );
    await expect(row(page, "chart.txt")).toHaveCount(0);
    await expect.poll(async () => parentOf("chart.txt")).toBe(notesId);
    // The click that ends a drag does not open the folder.
    await expect(page).toHaveURL(/\/files$/);
  });

  test("dragging a selected item carries the whole selection", async ({
    page,
    isMobile,
  }) => {
    test.skip(!!isMobile, "Drag is mouse-only; touch uses the Move drawer");
    await page.goto("/files");
    await select(page, "chart.txt", "stage-plot.png");
    const from = (await row(page, "chart.txt").boundingBox())!;
    const to = (await row(page, "Rehearsal Notes").boundingBox())!;
    await page.mouse.move(from.x + 120, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 140, from.y + from.height / 2 - 10, {
      steps: 4,
    });
    await expect(page.getByTestId("files-drag-overlay")).toHaveText(
      "Move 2 items",
    );
    await page.mouse.move(to.x + 120, to.y + to.height / 2, { steps: 8 });
    await page.mouse.up();
    await expect(page.getByTestId("files-toast")).toHaveText(
      'Moved 2 items to "Rehearsal Notes"',
    );
    await expect
      .poll(async () => [
        await parentOf("chart.txt"),
        await parentOf("stage-plot.png"),
      ])
      .toEqual([notesId, notesId]);
  });
});

test.describe("drag onto breadcrumbs", () => {
  test.skip(({ isMobile }) => !!isMobile, "Drag is mouse-only");

  const crumb = (page: Page, name: string) =>
    page.getByTestId("files-breadcrumbs").getByRole("link", { name });

  /** Drags a row onto a breadcrumb link and releases there (or just hovers). */
  async function dragToCrumb(
    page: Page,
    name: string,
    target: ReturnType<typeof crumb>,
    release = true,
  ) {
    const from = (await row(page, name).boundingBox())!;
    const to = (await target.boundingBox())!;
    await page.mouse.move(from.x + 120, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 140, from.y + from.height / 2 - 10, {
      steps: 4,
    });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
      steps: 8,
    });
    if (release) await page.mouse.up();
  }

  test("dropping on a parent breadcrumb moves the item and highlights it", async ({
    page,
  }) => {
    await page.goto(`/files/${notesId}`);
    await dragToCrumb(page, "take1.txt", crumb(page, "Files"), false);
    await expect(crumb(page, "Files")).toHaveAttribute(
      "data-move-over",
      "true",
    );
    await page.mouse.up();
    await expect(page.getByTestId("files-toast")).toHaveText(
      'Moved "take1.txt" to "Files"',
    );
    await expect(row(page, "take1.txt")).toHaveCount(0);
    await expect.poll(async () => parentOf("take1.txt")).toBe(rootId);
  });

  test("dropping on the current folder does nothing", async ({ page }) => {
    await page.goto(`/files/${notesId}`);
    const here = page
      .getByTestId("files-breadcrumbs")
      .locator('[aria-current="page"]:visible');
    const from = (await row(page, "take1.txt").boundingBox())!;
    const to = (await here.boundingBox())!;
    await page.mouse.move(from.x + 120, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 140, from.y + from.height / 2 - 10, {
      steps: 4,
    });
    await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, {
      steps: 8,
    });
    await page.mouse.up();
    // A refused or applied move would toast or drop the row; neither happens.
    await expect(row(page, "take1.txt")).toBeVisible();
    await expect(page.getByTestId("files-toast")).toHaveCount(0);
    await expect.poll(() => parentOf("take1.txt")).toBe(notesId);
  });

  test("protected breadcrumbs are not drop targets", async ({ page }) => {
    await page.goto(`/files/${m.gigFolderId}`);
    await dragToCrumb(page, "u1.png", crumb(page, "Gigs"), false);
    await expect(crumb(page, "Gigs")).not.toHaveAttribute(
      "data-move-over",
      "true",
    );
    await page.mouse.up();
    await expect(page.getByTestId("files-toast")).toHaveCount(0);
    await expect.poll(() => parentOf("u1.png")).toBe(m.gigFolderId);
  });

  test("a refused move onto an ancestor shows the error toast", async ({
    page,
  }) => {
    await page.goto(`/files/${m.gigFolderId}`);
    await dragToCrumb(page, "u1.png", crumb(page, "Files"));
    await expect(page.getByTestId("files-toast")).toHaveText(
      "Gig media is moved from the gig's media page.",
    );
    await expect(row(page, "u1.png")).toBeVisible();
    await expect.poll(() => parentOf("u1.png")).toBe(m.gigFolderId);
  });
});
