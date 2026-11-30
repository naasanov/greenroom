import { SONGS, USERS } from "@greenroom/db";
import type { APIRequestContext, Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import {
  BAND,
  DRIVE,
  FakeDrive,
  clientFor,
  linkDrive,
  setupDrive,
} from "./api-media-helpers.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";

const FILES = `/bands/${BAND}/files`;

// Gigs folder steps wait on a chain of API calls (link, status, folder listing).
const SLOW = { timeout: 20_000 };

async function pickerFolder(ava: APIRequestContext, name: string) {
  const picker = await (await ava.get(`${DRIVE}/fake-picker`)).json();
  return picker.folders.find((f: { name: string }) => f.name === name)
    .id as string;
}

async function driveStatus(ava: APIRequestContext) {
  return (await ava.get(`${DRIVE}/status`)).json() as Promise<{
    folderId: string | null;
    gigsFolderId: string | null;
  }>;
}

async function openDriveChooser(page: Page) {
  await page.goto("/settings?tab=connections");
  await page
    .getByTestId("settings-google-drive")
    .getByRole("button", { name: "Choose folder" })
    .click();
}

/** Links Drive over the API and returns an unpicked "Shows" folder inside Band stuff. */
async function linkedWithShows(ava: APIRequestContext, fake: FakeDrive) {
  await linkDrive(ava);
  const band = await pickerFolder(ava, "Band stuff");
  const shows = await fake.external({
    action: "folder",
    name: "Shows",
    parentId: band,
  });
  return { band, shows: shows.id as string };
}

test.describe("Drive import: gigs root step", () => {
  test.beforeEach(async ({ testApi, loginAs }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
  });

  test("choose an existing folder as the gigs root", async ({
    page,
    testApi,
  }) => {
    const ava = await clientFor(testApi, USERS.ava.email);
    const fake = await FakeDrive.create();
    const { band, shows } = await linkedWithShows(ava, fake);

    await openDriveChooser(page);
    const picker = page.getByTestId("drive-picker");
    await picker.getByRole("button", { name: "Band stuff" }).click();
    await expect(
      picker.getByRole("heading", { name: "Where do your gigs go?" }),
    ).toBeVisible(SLOW);
    await expect(picker).toContainText("nothing in Drive is moved or renamed");
    await expect(picker).toContainText("not gigs until you link them");
    await expect(
      picker.getByRole("radio", { name: "Gigs", exact: true }),
    ).toBeChecked();
    await picker.getByRole("radio", { name: "Shows" }).check();
    await picker.getByRole("button", { name: "Confirm" }).click();
    await expect(picker).toBeHidden(SLOW);

    await expect(page.getByTestId("settings-google-gigs-folder")).toContainText(
      "Gigs folder: Shows",
      SLOW,
    );
    const status = await driveStatus(ava);
    expect(status.folderId).toBe(band);
    expect(status.gigsFolderId).toBe(shows);
  });

  test("create a new Gigs folder", async ({ page, testApi }) => {
    const ava = await clientFor(testApi, USERS.ava.email);
    const fake = await FakeDrive.create();
    await linkedWithShows(ava, fake);

    await openDriveChooser(page);
    const picker = page.getByTestId("drive-picker");
    await picker.getByRole("button", { name: "Band stuff" }).click();
    await expect(
      picker.getByRole("heading", { name: "Where do your gigs go?" }),
    ).toBeVisible(SLOW);
    const reused = (await driveStatus(ava)).gigsFolderId;
    await picker
      .getByRole("radio", { name: "Create a new Gigs folder" })
      .check();
    await picker.getByRole("button", { name: "Confirm" }).click();
    await expect(picker).toBeHidden(SLOW);

    await expect
      .poll(async () => (await driveStatus(ava)).gigsFolderId)
      .not.toBe(reused);
    await expect(page.getByTestId("settings-google-gigs-folder")).toContainText(
      "Gigs folder: Gigs",
      SLOW,
    );
  });

  test("skip keeps the default Gigs folder", async ({ page, testApi }) => {
    const ava = await clientFor(testApi, USERS.ava.email);
    const fake = await FakeDrive.create();
    await linkedWithShows(ava, fake);

    await openDriveChooser(page);
    const picker = page.getByTestId("drive-picker");
    await picker.getByRole("button", { name: "Band stuff" }).click();
    await expect(
      picker.getByRole("heading", { name: "Where do your gigs go?" }),
    ).toBeVisible(SLOW);
    const kept = (await driveStatus(ava)).gigsFolderId;
    expect(kept).toBeTruthy();
    await picker.getByRole("button", { name: "Confirm" }).click();
    await expect(picker).toBeHidden(SLOW);
    expect((await driveStatus(ava)).gigsFolderId).toBe(kept);
    await expect(page.getByTestId("settings-google-gigs-folder")).toContainText(
      "Gigs folder: Gigs",
      SLOW,
    );
  });

  test("admins change the gigs folder later from settings", async ({
    page,
    testApi,
  }) => {
    const ava = await clientFor(testApi, USERS.ava.email);
    const fake = await FakeDrive.create();
    await linkDrive(ava);
    const band = await pickerFolder(ava, "Band stuff");
    const shows = await fake.external({
      action: "folder",
      name: "Shows",
      parentId: band,
    });
    await ava.post(`${DRIVE}/folder`, { data: { folderId: band } });

    await page.goto("/settings?tab=connections");
    const line = page.getByTestId("settings-google-gigs-folder");
    await expect(line).toContainText("Gigs folder: Gigs", SLOW);
    await line.getByRole("button", { name: "Change" }).click();
    const dialog = page.getByTestId("gigs-root-dialog");
    await dialog.getByRole("radio", { name: "Shows" }).check();
    await dialog.getByRole("button", { name: "Confirm" }).click();
    await expect(dialog).toBeHidden(SLOW);
    await expect(line).toContainText("Gigs folder: Shows", SLOW);
    expect((await driveStatus(ava)).gigsFolderId).toBe(shows.id);
  });
});

test.describe("link an existing folder to a gig", () => {
  let gig: { id: string; title: string };
  let other: { id: string; title: string };
  let ava: APIRequestContext;
  let fake: FakeDrive;
  let band: string;

  test.beforeEach(async ({ testApi, loginAs }) => {
    const seed = await testApi.seed("band");
    gig = seed.gigs.upcomingClub;
    other = seed.gigs.pastBar;
    await loginAs(USERS.ava.email);
    ava = await clientFor(testApi, USERS.ava.email);
    fake = await FakeDrive.create();
    band = (await setupDrive(ava)).folderId;
  });

  async function openLinkDialog(page: Page) {
    await page.goto(`/gigs/${gig.id}/media`);
    await page.getByTestId("media-link-folder").click();
    return page.getByTestId("folder-picker");
  }

  test("browse, link, and see the files in the gig media", async ({ page }) => {
    const old = await fake.external({
      action: "folder",
      name: "Old show",
      parentId: band,
    });
    await fake.external({
      action: "add",
      name: "old.png",
      parentId: old.id,
      mimeType: "image/png",
      content: "old",
    });

    const dialog = await openLinkDialog(page);
    await expect(
      dialog.getByRole("button", { name: "Old show" }),
    ).toBeVisible();
    await dialog.getByRole("button", { name: "Old show" }).click();
    await expect(
      dialog.getByRole("navigation", { name: "Breadcrumbs" }),
    ).toContainText("Old show");
    await dialog.getByRole("button", { name: "Link this folder" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      page.getByTestId("media-name").filter({ hasText: "old.png" }),
    ).toBeVisible();
  });

  test("a gig that already has a folder gets a friendly error", async ({
    page,
  }) => {
    const first = await fake.external({
      action: "folder",
      name: "First",
      parentId: band,
    });
    await fake.external({ action: "folder", name: "Second", parentId: band });
    const res = await ava.post(
      `/bands/${BAND}/gigs/${gig.id}/media/link-folder`,
      { data: { folderId: first.id } },
    );
    expect(res.status()).toBe(200);

    const dialog = await openLinkDialog(page);
    await dialog.getByRole("button", { name: "Second" }).click();
    await dialog.getByRole("button", { name: "Link this folder" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "This gig already has a Drive folder.",
    );
  });

  test("a folder used by another gig gets a friendly error", async ({
    page,
  }) => {
    const shared = await fake.external({
      action: "folder",
      name: "Shared",
      parentId: band,
    });
    const res = await ava.post(
      `/bands/${BAND}/gigs/${other.id}/media/link-folder`,
      { data: { folderId: shared.id } },
    );
    expect(res.status()).toBe(200);

    const dialog = await openLinkDialog(page);
    await dialog.getByRole("button", { name: "Shared" }).click();
    await dialog.getByRole("button", { name: "Link this folder" }).click();
    await expect(dialog.getByRole("alert")).toHaveText(
      "That folder is already linked to another gig.",
    );
  });
});

test.describe("song detail Files section", () => {
  let ava: APIRequestContext;
  let fake: FakeDrive;
  let band: string;

  test.beforeEach(async ({ testApi, loginAs }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
    ava = await clientFor(testApi, USERS.ava.email);
    fake = await FakeDrive.create();
    band = (await setupDrive(ava)).folderId;
  });

  async function addFile(
    name: string,
    link: boolean,
    mimeType = "application/pdf",
  ) {
    const f = await fake.external({
      action: "add",
      name,
      parentId: band,
      mimeType,
      content: name,
    });
    if (link) {
      const res = await ava.put(`${FILES}/items/${f.id}/songs`, {
        data: { songIds: [SONGS.skyline.id] },
      });
      expect(res.status()).toBe(200);
    }
    return f.id as string;
  }

  async function openSong(page: Page) {
    await openLibrary(page);
    await cards(page).filter({ hasText: SONGS.skyline.title }).click();
    return sheet(page).getByTestId("song-files");
  }

  test("lists linked files and marks trashed ones unavailable", async ({
    page,
  }) => {
    await addFile("chart.pdf", true);
    const gone = await addFile("old chart.pdf", true);
    await fake.external({ action: "trash", fileId: gone });

    const files = await openSong(page);
    const live = files
      .getByTestId("song-file")
      .filter({ hasText: "chart.pdf" });
    await expect(
      files.locator('[data-name="chart.pdf"][data-available="true"]'),
    ).toBeVisible();
    await expect(
      files.getByRole("link", { name: "Open chart.pdf" }),
    ).toBeVisible();
    await expect(live).toHaveCount(2);
    const unavailable = files.locator(
      '[data-name="old chart.pdf"][data-available="false"]',
    );
    await expect(unavailable).toContainText("File unavailable");
    await expect(
      files.getByRole("button", { name: "Unlink old chart.pdf" }),
    ).toBeVisible();
  });

  test("unlinks an unavailable (trashed) file", async ({ page }) => {
    await addFile("chart.pdf", true);
    const gone = await addFile("old chart.pdf", true);
    await fake.external({ action: "trash", fileId: gone });

    const files = await openSong(page);
    await files.getByRole("button", { name: "Unlink old chart.pdf" }).click();
    await expect(files.getByTestId("song-file")).toHaveCount(1);
    await expect(files.locator('[data-name="old chart.pdf"]')).toHaveCount(0);
    const songs = await (
      await ava.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
    ).json();
    expect(songs.map((f: { name: string }) => f.name)).toEqual(["chart.pdf"]);
  });

  test("Download of a file deleted in Drive shows a toast and refreshes the row", async ({
    page,
  }) => {
    await addFile("chart.pdf", true);
    const gone = await addFile("old chart.pdf", true);
    const files = await openSong(page);
    await expect(files.getByTestId("song-file")).toHaveCount(2);
    await fake.external({ action: "delete", fileId: gone });
    await files.getByRole("button", { name: "Download old chart.pdf" }).click();
    await expect(page.getByTestId("files-toast")).toHaveText("File not found");
    await expect(
      files.locator('[data-name="old chart.pdf"][data-available="true"]'),
    ).toHaveCount(0);
  });

  test("image and audio files open in the in-app viewer", async ({ page }) => {
    await addFile("cover.png", true, "image/png");
    await addFile("demo.mp3", true, "audio/mpeg");
    const files = await openSong(page);
    await files.getByRole("button", { name: "Open cover.png" }).click();
    await expect(page.getByTestId("viewer-image")).toBeVisible();
    await page.getByRole("button", { name: "Close viewer" }).click();
    await expect(page.getByTestId("file-viewer")).toHaveCount(0);
    await files.getByRole("button", { name: "Open demo.mp3" }).click();
    await expect(page.getByTestId("viewer-audio")).toBeVisible();
  });

  test("other files open externally and every file has Open in Drive", async ({
    page,
  }) => {
    const id = await addFile("chart.pdf", true);
    const files = await openSong(page);
    const link = files.getByRole("link", { name: "Open chart.pdf" });
    await expect(link).toHaveAttribute("target", "_blank");
    await expect(page.getByTestId("file-viewer")).toHaveCount(0);
    const drive = files.getByRole("link", { name: "Open in Drive" });
    await expect(drive).toHaveAttribute(
      "href",
      `https://drive.google.com/open?id=${encodeURIComponent(id)}`,
    );
    await expect(drive).toHaveAttribute("target", "_blank");
    await expect(drive).toHaveAttribute("rel", /noopener/);
  });

  test("Escape closes only the viewer and a Google Doc links to Drive", async ({
    page,
  }) => {
    await addFile("cover.png", true, "image/png");
    const doc = await addFile(
      "setlist",
      true,
      "application/vnd.google-apps.document",
    );
    const files = await openSong(page);
    await files.getByRole("button", { name: "Open cover.png" }).click();
    await expect(page.getByTestId("viewer-image")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("file-viewer")).toHaveCount(0);
    await expect(files).toBeVisible();
    await expect(
      files.getByRole("link", { name: "Open setlist" }),
    ).toHaveAttribute(
      "href",
      `https://drive.google.com/open?id=${encodeURIComponent(doc)}`,
    );
  });

  test("a linked folder opens its Files page", async ({ page }) => {
    const folder = await fake.external({
      action: "folder",
      name: "Skyline charts",
      parentId: band,
    });
    const res = await ava.put(`${FILES}/items/${folder.id}/songs`, {
      data: { songIds: [SONGS.skyline.id] },
    });
    expect(res.status()).toBe(200);
    const files = await openSong(page);
    await files.getByRole("link", { name: "Open Skyline charts" }).click();
    await expect(page).toHaveURL(new RegExp(`/files/${folder.id}$`));
    await expect(page.getByTestId("files-breadcrumbs")).toContainText(
      "Skyline charts",
    );
  });

  test("unlink removes the song from the file", async ({ page }) => {
    const id = await addFile("chart.pdf", true);
    const files = await openSong(page);
    await files.getByRole("button", { name: "Unlink chart.pdf" }).click();
    await expect(files.getByTestId("song-file")).toHaveCount(0);
    await expect(files).toContainText("No files linked.");
    const songs = await (
      await ava.get(`/bands/${BAND}/songs/${SONGS.skyline.id}/files`)
    ).json();
    expect(songs).toHaveLength(0);
    expect(id).toBeTruthy();
  });

  test("groups a linked folder's auto-added files under a collapsible folder row", async ({
    page,
  }) => {
    const folder = await fake.external({
      action: "folder",
      name: "Skyline stuff",
      parentId: band,
    });
    const inFolder = ["one.png", "two.png", "three.png"];
    for (const name of inFolder)
      await fake.external({
        action: "add",
        name,
        parentId: folder.id,
        mimeType: "image/png",
      });
    // Hand-linked inside the folder, it takes over the auto link and stays ungrouped.
    const hand = await fake.external({
      action: "add",
      name: "hand.png",
      parentId: folder.id,
      mimeType: "image/png",
    });
    await addFile("loose.pdf", true);
    const link = (id: string) =>
      ava.put(`${FILES}/items/${id}/songs`, {
        data: { songIds: [SONGS.skyline.id] },
      });
    expect((await link(folder.id)).status()).toBe(200);
    expect((await link(hand.id)).status()).toBe(200);

    const files = await openSong(page);
    const group = files.getByTestId("song-folder-files");
    await expect(files.getByTestId("song-file")).toHaveCount(6);
    await expect(group.getByTestId("song-file")).toHaveCount(3);
    for (const name of inFolder)
      await expect(group.locator(`[data-name="${name}"]`)).toBeVisible();
    for (const name of ["hand.png", "loose.pdf"]) {
      await expect(files.locator(`[data-name="${name}"]`)).toBeVisible();
      await expect(group.locator(`[data-name="${name}"]`)).toHaveCount(0);
    }
    const noOverflow = await files.evaluate(
      (el) => el.scrollWidth <= el.clientWidth,
    );
    expect(noOverflow).toBe(true);

    // The chevron hides and restores the nested files; the folder row stays.
    const toggle = files.getByRole("button", {
      name: /^(Collapse|Expand) Skyline stuff$/,
    });
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await toggle.click();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await expect(group).toHaveCount(0);
    await expect(files.getByTestId("song-file")).toHaveCount(3);
    await toggle.click();
    await expect(group.getByTestId("song-file")).toHaveCount(3);

    // Unlinking the folder drops the group and its auto-added links only.
    await files.getByRole("button", { name: "Unlink Skyline stuff" }).click();
    await expect(files.locator('[data-name="Skyline stuff"]')).toHaveCount(0);
    await expect(group).toHaveCount(0);
    await expect(files.getByTestId("song-file")).toHaveCount(2);
    await expect(files.locator('[data-name="hand.png"]')).toBeVisible();
    await expect(files.locator('[data-name="loose.pdf"]')).toBeVisible();
  });

  test("add file links a picked file to the song", async ({ page }) => {
    await addFile("lyrics.pdf", false);
    const files = await openSong(page);
    await expect(files).toContainText("No files linked.");
    await files.getByRole("button", { name: "Add file" }).click();
    const dialog = page.getByTestId("folder-picker");
    await dialog.getByRole("button", { name: "Select lyrics.pdf" }).click();
    await expect(dialog).toBeHidden();
    await expect(
      files.locator('[data-name="lyrics.pdf"][data-available="true"]'),
    ).toBeVisible();
  });
});
