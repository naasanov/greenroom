import type { BandSeedResult } from "@greenroom/db";
import { SONGS, USERS } from "@greenroom/db";
import type { Page, Route } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { WEB_URL } from "../src/env.js";
import { BAND, clientFor, setupDrive } from "./api-media-helpers.js";
import { seedGigMedia, type MediaSeed } from "./media-gallery-helpers.js";

// Route stubs cannot intercept requests from a page controlled by the service worker (WebKit).
test.use({ serviceWorkers: "block" });

let seed: BandSeedResult;
let m: MediaSeed;
let rootId: string;
let notesId: string;

const nav = (page: Page, isMobile: boolean) =>
  page.getByTestId(isMobile ? "bottom-tab-bar" : "top-tabs");
const row = (page: Page, name: string) =>
  page.locator(`[data-testid="file-row"][data-name="${name}"]:visible`);

/** Counts browser downloads the page starts from now on. */
function countDownloads(page: Page) {
  let n = 0;
  page.on("download", () => n++);
  return { count: () => n };
}

async function openMenu(page: Page, name: string) {
  const trigger = page.getByRole("button", { name: `Actions for ${name}` });
  await trigger.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await trigger.click();
}

/** New menu: the speed-dial FAB at every width. */
async function newAction(page: Page, action: "folder" | "upload") {
  // Next keeps earlier /files pages mounted but hidden, so match the visible copy only.
  await page
    .getByRole("button", { name: "New", exact: true })
    .filter({ visible: true })
    .click();
  await page
    .getByTestId(`fab-action-${action === "folder" ? "new-folder" : "upload"}`)
    .filter({ visible: true })
    .click();
}

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png"] });
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  rootId = root.folder.id;
  const notes = await m.fake.external({
    action: "folder",
    name: "Rehearsal Notes",
    parentId: rootId,
  });
  notesId = notes.id;
  await m.fake.external({
    action: "folder",
    name: "Old Takes",
    parentId: notesId,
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

test("Files tab appears in the nav and shows the Drive root", async ({
  page,
  isMobile,
}) => {
  await page.goto("/events");
  await nav(page, !!isMobile).getByRole("link", { name: "Files" }).click();
  await expect(page).toHaveURL(/\/files$/);
  await expect(
    nav(page, !!isMobile).getByRole("link", { name: "Files" }),
  ).toHaveAttribute("aria-current", "page");
  await expect(page.getByTestId("files-tab")).toBeVisible();
  await expect(row(page, "Rehearsal Notes")).toBeVisible();
  await expect(row(page, "stage-plot.png")).toBeVisible();
  // Folders sort before files.
  const kinds = await page
    .getByTestId("file-row")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-kind")));
  expect(kinds.indexOf("file")).toBeGreaterThan(kinds.lastIndexOf("folder"));
  await page.reload();
  await expect(page).toHaveURL(/\/files$/);
  await expect(row(page, "Rehearsal Notes")).toBeVisible();
});

test("breadcrumbs follow entering and leaving folders", async ({ page }) => {
  await page.goto("/files");
  await page.getByRole("link", { name: "Open Rehearsal Notes" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/files/rehearsal-notes-${notesId}$`),
  );
  const crumbs = page.getByTestId("files-breadcrumbs");
  await expect(crumbs.getByRole("link", { name: "Files" })).toBeVisible();
  await expect(crumbs.locator('[aria-current="page"]:visible')).toHaveText(
    "Rehearsal Notes",
  );
  await page.getByRole("link", { name: "Open Old Takes" }).click();
  await expect(crumbs.locator('[aria-current="page"]:visible')).toHaveText(
    "Old Takes",
  );
  await expect(
    page.getByText("This folder is empty").filter({ visible: true }),
  ).toBeVisible();
  await page.goBack();
  await expect(crumbs.locator('[aria-current="page"]:visible')).toHaveText(
    "Rehearsal Notes",
  );
  await crumbs.getByRole("link", { name: "Files" }).click();
  await expect(page).toHaveURL(/\/files$/);
  await expect(row(page, "chart.txt")).toBeVisible();
});

test("creates a folder from the New menu", async ({ page }) => {
  await page.goto("/files");
  // The FAB is the only New entry point at every width.
  await expect(
    page
      .getByRole("button", { name: "New", exact: true })
      .filter({ visible: true }),
  ).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "New folder" })).toHaveCount(
    0,
  );
  await newAction(page, "folder");
  await page.getByRole("textbox", { name: "Name" }).fill("Setlists 2027");
  await page.getByRole("button", { name: "Create" }).click();
  await expect(row(page, "Setlists 2027")).toBeVisible();
  expect(await m.fake.byName("Setlists 2027")).toMatchObject({
    parentId: rootId,
  });
});

const textFile = (name: string, body = "hello") => ({
  name,
  mimeType: "text/plain",
  buffer: Buffer.from(body),
});

async function pickFiles(page: Page, files: ReturnType<typeof textFile>[]) {
  const chooser = page.waitForEvent("filechooser");
  await newAction(page, "upload");
  await (await chooser).setFiles(files);
}

test("uploads several files into the root from the picker", async ({
  page,
}) => {
  await page.goto("/files");
  await expect(row(page, "chart.txt")).toBeVisible();
  await pickFiles(page, [
    textFile("riff-one.txt"),
    textFile("riff-two.txt", "two"),
  ]);
  await expect(row(page, "riff-one.txt")).toBeVisible();
  await expect(row(page, "riff-two.txt")).toBeVisible();
  expect(await m.fake.byName("riff-one.txt")).toMatchObject({
    parentId: rootId,
  });
});

test("uploads into a nested folder and the file appears in its listing", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("link", { name: "Open Rehearsal Notes" }).click();
  await expect(page).toHaveURL(
    new RegExp(`/files/rehearsal-notes-${notesId}$`),
  );
  await pickFiles(page, [textFile("nested-take.txt")]);
  await expect(row(page, "nested-take.txt")).toBeVisible();
  expect(await m.fake.byName("nested-take.txt")).toMatchObject({
    parentId: notesId,
  });
});

test("dropping files on a folder row uploads into that folder", async ({
  page,
  isMobile,
}) => {
  test.skip(!!isMobile, "Drag and drop is desktop only");
  await page.goto("/files");
  const dataTransfer = await page.evaluateHandle(() => {
    const dt = new DataTransfer();
    dt.items.add(new File(["drop"], "dropped.txt", { type: "text/plain" }));
    return dt;
  });
  await row(page, "Rehearsal Notes").dispatchEvent("dragover", {
    dataTransfer,
  });
  await row(page, "Rehearsal Notes").dispatchEvent("drop", { dataTransfer });
  await expect
    .poll(async () => (await m.fake.byName("dropped.txt"))?.parentId)
    .toBe(notesId);
  await expect(row(page, "dropped.txt")).toHaveCount(0);
});

test("uploading into a gig folder is not offered and the server refusal shows", async ({
  page,
}) => {
  await page.goto(`/files/${rootId}`);
  await page.getByRole("link", { name: "Open Gigs" }).click();
  // The gig folder row is not a drop target.
  await expect(row(page, m.gigTitle)).toBeVisible();
  await expect(row(page, m.gigTitle)).not.toHaveAttribute("data-drop-folder");

  await page.goto(`/files/${m.gigFolderId}`);
  await pickFiles(page, [textFile("nope.txt")]);
  const failed = page.locator(
    '[data-testid="upload-tile"][data-name="nope.txt"]',
  );
  await expect(failed).toHaveAttribute("data-status", "error");
  await expect(failed.getByTestId("upload-error")).toContainText(
    "Upload gig files from the gig",
  );
  await failed.getByTestId("upload-cancel").click();
  await page
    .getByRole("button", { name: "Cancel upload", exact: true })
    .click();
  await expect(failed).toHaveCount(0);
});

test("renames an item", async ({ page }) => {
  await page.goto("/files");
  await openMenu(page, "chart.txt");
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const name = page.getByRole("textbox", { name: "Name" });
  await expect(name).toHaveValue("chart.txt");
  await name.fill("chord-chart.txt");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(row(page, "chord-chart.txt")).toBeVisible();
  await expect(row(page, "chart.txt")).toHaveCount(0);
  expect(await m.fake.byName("chord-chart.txt")).toBeTruthy();
});

test("moves an item to trash after confirming", async ({ page }) => {
  await page.goto("/files");
  await openMenu(page, "chart.txt");
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  const confirm = page.getByRole("alertdialog");
  await confirm.getByRole("button", { name: "Cancel" }).click();
  await expect(row(page, "chart.txt")).toBeVisible();

  await openMenu(page, "chart.txt");
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Move to trash" })
    .click();
  await expect(row(page, "chart.txt")).toHaveCount(0);
  expect((await m.fake.byName("chart.txt"))?.trashed).toBe(true);
});

test("selection mode trashes several items", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/files");
  await page.getByRole("button", { name: "Select items" }).click();
  await page.getByRole("button", { name: "Select chart.txt" }).click();
  await page.getByRole("button", { name: "Select stage-plot.png" }).click();
  await expect(page.getByTestId("selection-count")).toHaveText("2");
  await page
    .getByTestId("selection-bar")
    .getByRole("button", { name: "Move to trash" })
    .click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Move to trash" })
    .click();
  await expect(row(page, "chart.txt")).toHaveCount(0);
  await expect(row(page, "stage-plot.png")).toHaveCount(0);
  await expect(row(page, "Rehearsal Notes")).toBeVisible();
});

test("gigs root and gig folders look distinct and cannot be trashed", async ({
  page,
}) => {
  await page.goto("/files");
  const gigsRoot = row(page, "Gigs");
  await expect(gigsRoot.getByTestId("gigs-root-icon")).toBeVisible();
  await expect(gigsRoot.getByTestId("gigs-root-badge")).toHaveCount(0);
  await expect(gigsRoot).not.toContainText("Gig folders");
  await expect(
    row(page, "Rehearsal Notes").getByTestId("folder-icon"),
  ).toBeVisible();

  await openMenu(page, "Gigs");
  await expect(
    page.getByRole("menuitem", { name: "Move to trash" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: "Open Gigs" }).click();
  const gigFolder = row(page, m.gigTitle);
  await expect(gigFolder.getByTestId("gig-folder-icon")).toBeVisible();
  await expect(gigFolder).toContainText("Gig");

  await openMenu(page, m.gigTitle);
  await expect(
    page.getByRole("menuitem", { name: "Move to trash" }),
  ).toBeDisabled();
  await expect(page.getByTestId("trash-locked-hint")).toHaveText(
    "Delete the gig to remove its folder",
  );
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: `Open ${m.gigTitle}` }).click();
  await expect(page).toHaveURL(new RegExp(`/gigs/${m.gigId}/media$`));
  await expect(page.getByTestId("media-gallery")).toBeVisible();
});

test("folder menu links a plain folder to a gig; protected folders show a blocked trash action", async ({
  page,
}) => {
  const target = seed.gigs.tentative;
  await page.goto("/files");
  await openMenu(page, "stage-plot.png");
  await expect(page.getByRole("menuitem", { name: "Link to gig" })).toHaveCount(
    0,
  );
  await page.keyboard.press("Escape");

  await openMenu(page, "Rehearsal Notes");
  await page.getByRole("menuitem", { name: "Link to gig" }).click();
  const dialog = page.getByTestId("link-gig-dialog");
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: new RegExp(target.title) }).click();
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("files-toast")).toContainText(
    'Linked "Rehearsal Notes"',
  );
  await expect(row(page, target.title)).toBeVisible();
  await expect(
    row(page, target.title).getByTestId("gig-folder-icon"),
  ).toBeVisible();

  await openMenu(page, "Gigs");
  await expect(page.getByRole("menuitem", { name: "Link to gig" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("menuitem", { name: "Move to trash" }),
  ).toBeDisabled();
  await expect(page.getByTestId("trash-locked-hint")).toBeVisible();
});

test("links a file to songs and shows the chip", async ({ page }) => {
  await page.goto("/files");
  await openMenu(page, "chart.txt");
  await page.getByRole("menuitem", { name: "Link to songs" }).click();
  const drawer = page.getByRole("dialog", { name: "Link to songs" });
  await drawer.getByRole("textbox", { name: "Search songs" }).fill("Skyline");
  await expect(
    drawer.getByRole("checkbox", { name: /Skyline Drive/ }),
  ).toBeVisible();
  await expect(
    drawer.getByRole("checkbox", { name: /Paper Planes/ }),
  ).toHaveCount(0);
  await drawer.getByRole("checkbox", { name: /Skyline Drive/ }).click();
  await drawer.getByRole("button", { name: "Save" }).click();
  await expect(drawer).toBeHidden();
  await expect(row(page, "chart.txt").getByTestId("file-song-chip")).toHaveText(
    SONGS.skyline.title,
  );
});

test("opens a file in the viewer", async ({ page }) => {
  await page.goto("/files");
  await page.getByRole("button", { name: "Open stage-plot.png" }).click();
  const viewer = page.getByRole("dialog", { name: "stage-plot.png" });
  await expect(viewer.getByTestId("viewer-image")).toBeAttached();
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await expect(viewer).toBeHidden();
});

test("the viewer's more menu renames and trashes the open file", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("button", { name: "Open stage-plot.png" }).click();
  const viewer = page.getByRole("dialog", { name: "stage-plot.png" });
  await viewer.getByRole("button", { name: "More actions" }).click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toBeHidden();
  await expect(viewer).toBeVisible();
  await viewer.getByRole("button", { name: "More actions" }).click();
  // Download and Share stay toolbar buttons, so the menu omits them.
  await expect(page.getByRole("menuitem", { name: "Download" })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await expect(page.getByRole("textbox", { name: "Name" })).toHaveValue(
    "stage-plot.png",
  );
  await page.getByRole("button", { name: "Cancel" }).click();

  await viewer.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Move to trash" })
    .click();
  await expect(viewer).toBeHidden();
  await expect(row(page, "stage-plot.png")).toHaveCount(0);
  expect((await m.fake.byName("stage-plot.png"))?.trashed).toBe(true);
});

test("a ?file= link opens the viewer and closing drops the marker", async ({
  page,
}) => {
  const file = await m.fake.byName("stage-plot.png");
  await page.goto(`/files?file=${file!.id}`);
  const viewer = page.getByRole("dialog", { name: "stage-plot.png" });
  await expect(viewer.getByTestId("viewer-image")).toBeAttached();
  await viewer.getByRole("button", { name: "Close viewer" }).click();
  await expect(viewer).toBeHidden();
  await expect(page).toHaveURL(/\/files$/);
  await expect(row(page, "chart.txt")).toBeVisible();
});

test("a ?file= link to a missing file shows the plain folder", async ({
  page,
}) => {
  await page.goto("/files?file=does-not-exist");
  await expect(row(page, "stage-plot.png")).toBeVisible();
  await expect(page.getByTestId("file-viewer")).toBeHidden();
  await expect(page).toHaveURL(/\/files$/);
});

test("Download from the file menu starts a browser download", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Playwright WebKit emits no download event for attachment navigations",
  );
  await page.goto("/files");
  const downloads = countDownloads(page);
  await openMenu(page, "chart.txt");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("menuitem", { name: "Download" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe("chart.txt");
  await expect(page.getByTestId("files-toast")).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(downloads.count()).toBe(1);
});

test("Download of a file deleted in Drive shows a toast and stays on the page", async ({
  page,
}) => {
  await page.goto("/files");
  await expect(row(page, "chart.txt")).toBeVisible();
  const downloads = countDownloads(page);
  const file = await m.fake.byName("chart.txt");
  await m.fake.external({ action: "delete", fileId: file!.id });
  await openMenu(page, "chart.txt");
  await page.getByRole("menuitem", { name: "Download" }).click();
  await expect(page.getByTestId("files-toast")).toHaveText("File not found");
  await page.waitForTimeout(500);
  expect(downloads.count()).toBe(0);
  await expect(page).toHaveURL(/\/files$/);
  // The stale entry drops out of the refetched listing.
  await expect(row(page, "chart.txt")).toHaveCount(0);
});

test("Download in the viewer of a deleted file shows the toast", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("button", { name: "Open chart.txt" }).click();
  const viewer = page.getByRole("dialog", { name: "chart.txt" });
  const downloads = countDownloads(page);
  const file = await m.fake.byName("chart.txt");
  await m.fake.external({ action: "delete", fileId: file!.id });
  await viewer.getByRole("button", { name: "Download" }).first().click();
  await expect(page.getByTestId("files-toast")).toHaveText("File not found");
  await expect(page).toHaveURL(/\/files(\?|$)/);
  await page.waitForTimeout(500);
  expect(downloads.count()).toBe(0);
  // The refetched listing drops the file, which closes the viewer.
  await expect(viewer).toBeHidden();
});

test("double-clicking Download in the viewer checks and downloads once", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "Playwright WebKit emits no download event for attachment navigations",
  );
  await page.goto("/files");
  await page.getByRole("button", { name: "Open chart.txt" }).click();
  const viewer = page.getByRole("dialog", { name: "chart.txt" });
  const downloads = countDownloads(page);
  const checks: string[] = [];
  page.on("request", (r) => {
    if (r.url().includes("/content?download=1") && r.headers()["range"])
      checks.push(r.url());
  });
  await Promise.all([
    page.waitForEvent("download"),
    viewer.getByRole("button", { name: "Download" }).first().dblclick(),
  ]);
  await page.waitForTimeout(500);
  expect(downloads.count()).toBe(1);
  expect(checks).toHaveLength(1);
});

test("Copy link in the file menu copies the deep link", async ({
  page,
  context,
  isMobile,
  browserName,
}) => {
  test.skip(
    !!isMobile || browserName !== "chromium",
    "clipboard reads are only granted on desktop Chromium",
  );
  await context.grantPermissions(["clipboard-read", "clipboard-write"], {
    origin: WEB_URL,
  });
  const file = await m.fake.byName("stage-plot.png");
  await page.goto("/files");
  await openMenu(page, "stage-plot.png");
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(page.getByTestId("files-toast")).toHaveText("Link copied");
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toBe(`${WEB_URL}/files?file=${file!.id}`);
});

test("the header links to the band's Drive folder in a new tab", async ({
  page,
}) => {
  const status = await (
    await m.ava.get(`/bands/${BAND}/integrations/google/drive/status`)
  ).json();
  await page.goto("/files");
  const link = page
    .getByRole("link", { name: "Open in Drive" })
    .filter({ visible: true });
  await expect(link).toHaveAttribute("href", status.folderUrl, {
    timeout: 20_000,
  });
  await expect(link).toHaveAttribute("target", "_blank");
  await expect(link).toHaveAttribute("rel", /noopener/);
});

test("a Google document opens in Drive in a new tab", async ({ page }) => {
  const doc = await m.fake.external({
    action: "add",
    name: "Set notes",
    parentId: rootId,
    mimeType: "application/vnd.google-apps.document",
    content: "doc",
  });
  await page.goto("/files");
  const popup = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Open Set notes" }).click();
  const tab = await popup;
  expect(tab.url()).toContain(`drive.google.com/open?id=${doc.id}`);
  await expect(page.getByTestId("file-viewer")).toBeHidden();
});

test("view mode persists across reloads and offers compact previews", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("radio", { name: "Large previews" }).click();
  await expect(page.getByTestId("files-grid")).toHaveAttribute(
    "data-density",
    "grid",
  );
  await page.getByRole("radio", { name: "Compact previews" }).click();
  await expect(page.getByTestId("files-grid")).toHaveAttribute(
    "data-density",
    "compact",
  );
  await page.reload();
  await expect(page.getByTestId("files-grid")).toHaveAttribute(
    "data-density",
    "compact",
  );
  await page.getByRole("radio", { name: "List" }).click();
  await expect(page.getByTestId("files-list")).toBeVisible();
});

test("a legacy stored grid value opens the large previews grid", async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem("gr-files-view", "grid"));
  await page.goto("/files");
  await expect(page.getByTestId("files-grid")).toHaveAttribute(
    "data-density",
    "grid",
  );
});

test("closing a gig's media page returns to the Files folder", async ({
  page,
}) => {
  await page.goto("/files");
  await page.getByRole("link", { name: "Open Gigs" }).click();
  await expect(row(page, m.gigTitle)).toBeVisible();
  const folderUrl = page.url();
  await page.getByRole("link", { name: `Open ${m.gigTitle}` }).click();
  await expect(page).toHaveURL(new RegExp(`/gigs/${m.gigId}/media$`));
  await page.getByRole("button", { name: "Back to gig" }).click();
  await expect(page).toHaveURL(folderUrl);
  await expect(row(page, m.gigTitle)).toBeVisible();
});

test("an unlinked band sees the Drive link prompt", async ({
  page,
  testApi,
  loginAs,
}) => {
  await testApi.reset();
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const folderCalls: string[] = [];
  const failures: string[] = [];
  page.on("request", (r) => {
    if (/\/files\/folder/.test(r.url())) folderCalls.push(r.url());
  });
  page.on("console", (m) => {
    if (m.type() === "error" && /409/.test(m.text())) failures.push(m.text());
  });
  await page.goto("/events");
  await expect(
    page.getByRole("link", { name: "Files" }).first(),
  ).toBeAttached();
  await page.goto("/files");
  await expect(page.getByTestId("drive-link-prompt")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open in Drive" })).toHaveCount(
    0,
  );
  await expect(page.getByTestId("file-row")).toHaveCount(0);
  expect(folderCalls).toEqual([]);
  expect(failures).toEqual([]);
});

/** A synthetic cross-origin API error in the envelope the API uses. */
const apiError = (route: Route, status: number, code: string) =>
  route.fulfill({
    status,
    headers: {
      "access-control-allow-origin": WEB_URL,
      "access-control-allow-credentials": "true",
    },
    json: { code, message: code },
  });
const notLinked = (route: Route) => apiError(route, 409, "GOOGLE_NOT_LINKED");

test("a cached 409 listing clears once Drive is linked", async ({
  page,
  isMobile,
}) => {
  test.skip(!!isMobile, "WebKit does not reliably apply page.route");
  let calls = 0;
  // The first answer stands for one given before the link; the status already says ready.
  await page.route("**/files/folder/root", (route) =>
    calls++ === 0 ? notLinked(route) : route.continue(),
  );
  await page.goto("/files");
  await expect(row(page, "chart.txt")).toBeVisible();
  await expect(page.getByTestId("drive-link-prompt")).toHaveCount(0);
  expect(calls).toBe(2);
});

test("a 409 that persists beside a ready status offers Retry, not the Drive prompt", async ({
  page,
  isMobile,
}) => {
  test.skip(!!isMobile, "WebKit does not reliably apply page.route");
  let refuse = true;
  let calls = 0;
  // The shell's idle prefetch asks for the same listing, so it is held off.
  await page.addInitScript(() => {
    window.requestIdleCallback = () => 0;
  });
  await page.route("**/files/folder/root", (route) => {
    calls++;
    return refuse ? notLinked(route) : route.continue();
  });
  await page.goto("/files");
  // The automatic second ask is spent before the listing is allowed through.
  await expect.poll(() => calls).toBe(2);
  await expect(page.getByText("Could not load files")).toBeVisible();
  await expect(page.getByTestId("drive-link-prompt")).toHaveCount(0);
  refuse = false;
  await page.getByRole("button", { name: "Retry" }).click();
  await expect(row(page, "chart.txt")).toBeVisible();
});

test("a Drive outage shows a retryable error, not Folder not found", async ({
  page,
}) => {
  await m.fake.failGetFile();
  try {
    await page.goto(`/files/${notesId}`);
    // The listing query retries twice before it settles on the error.
    const error = page.getByText("Could not load files").filter({
      visible: true,
    });
    await expect(error).toBeVisible({ timeout: 20_000 });
    await expect(
      page
        .getByText("Google Drive is not responding right now")
        .filter({ visible: true }),
    ).toBeVisible();
    await expect(
      page.getByText("Folder not found").filter({ visible: true }),
    ).toHaveCount(0);
  } finally {
    await m.fake.clearFailures();
  }
  await page
    .getByRole("button", { name: "Retry" })
    .filter({ visible: true })
    .click();
  await expect(row(page, "Old Takes")).toBeVisible();
});

test("without a Drive status the 409 prompt holds, then clears once Drive is linked", async ({
  page,
  isMobile,
  testApi,
  loginAs,
}) => {
  test.skip(!!isMobile, "WebKit does not reliably apply page.route");
  // Two rounds of status retry backoff plus seeding outlast the default timeout.
  test.setTimeout(60_000);
  await testApi.reset();
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  let statusDown = true;
  let statusCalls = 0;
  let listingCalls = 0;
  await page.route("**/integrations/google", (route) => {
    if (!statusDown) return route.continue();
    statusCalls++;
    return apiError(route, 500, "INTERNAL");
  });
  page.on("request", (r) => {
    if (r.url().endsWith("/files/folder/root")) listingCalls++;
  });
  await page.goto("/files");
  const prompt = page
    .getByTestId("drive-link-prompt")
    .filter({ visible: true });
  await expect(prompt).toBeVisible({ timeout: 30_000 });
  // The prompt asks for the status again; a second failed round leaves it in place.
  await expect
    .poll(() => statusCalls, { timeout: 30_000 })
    .toBeGreaterThanOrEqual(8);
  await page.waitForTimeout(500);
  await expect(prompt).toBeVisible();
  expect(listingCalls).toBe(1);

  statusDown = false;
  await setupDrive(await clientFor(testApi, USERS.ava.email));
  await nav(page, false).getByRole("link", { name: "Events" }).click();
  await expect(page).toHaveURL(/\/events/);
  await nav(page, false).getByRole("link", { name: "Files" }).click();
  await expect(row(page, "Gigs")).toBeVisible();
  await expect(prompt).toHaveCount(0);
});
