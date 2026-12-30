import { SONGS, USERS } from "@greenroom/db";
import type { APIRequestContext, Locator, Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { BAND, FakeDrive, clientFor, setupDrive } from "./api-media-helpers.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";

const FILES = `/bands/${BAND}/files`;

async function openSong(page: Page, title: string) {
  await openLibrary(page);
  await cards(page).filter({ hasText: title }).click();
  return sheet(page);
}

/** A bounding box read twice in a row with the same result, so no animation is in flight. */
async function settledBox(locator: Locator) {
  let last = "";
  await expect
    .poll(async () => {
      const now = JSON.stringify(await locator.boundingBox());
      const stable = now === last;
      last = now;
      return stable;
    })
    .toBe(true);
  return (await locator.boundingBox())!;
}

test.describe("song sidebar Files section", () => {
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

  async function addPdf(name: string, parentId: string) {
    const f = await fake.external({
      action: "add",
      name,
      parentId,
      mimeType: "application/pdf",
      content: name,
    });
    const res = await ava.put(`${FILES}/items/${f.id}/songs`, {
      data: { songIds: [SONGS.skyline.id] },
    });
    expect(res.status()).toBe(200);
    return f.id as string;
  }

  test("a filename links to the file in its Files folder", async ({ page }) => {
    const folder = await fake.external({
      action: "folder",
      name: "Charts",
      parentId: band,
    });
    const nested = await addPdf("nested.pdf", folder.id);
    const s = await openSong(page, SONGS.skyline.title);

    const link = s.getByRole("link", { name: "Open nested.pdf" });
    await expect(link).toHaveAttribute(
      "href",
      `/files/folder-${folder.id}?file=${nested}`,
    );
    await expect(link).not.toHaveAttribute("target", "_blank");
    await link.click();
    await expect(page).toHaveURL(
      new RegExp(`/files/charts-${folder.id}\\?file=${nested}$`),
    );
    await expect(page.getByTestId("file-viewer")).toBeVisible();
  });

  test("the empty state points at Link to songs in Files", async ({ page }) => {
    const s = await openSong(page, SONGS.skyline.title);
    const files = s.getByTestId("song-files");
    await expect(files).toContainText(
      'Link a file with "Link to songs" in Files',
    );
    await expect(files.getByTestId("song-file")).toHaveCount(0);

    const link = files.getByRole("link", { name: "Files", exact: true });
    await expect(link).toHaveAttribute("href", "/files");
    await link.click();
    await expect(page).toHaveURL(/\/files$/);
  });

  test("the Files section has no add file button", async ({ page }) => {
    await addPdf("chart.pdf", band);
    const s = await openSong(page, SONGS.skyline.title);
    await expect(s.getByTestId("song-file")).toHaveCount(1);
    await expect(s.getByRole("button", { name: /add file/i })).toHaveCount(0);
    await expect(page.getByTestId("folder-picker")).toHaveCount(0);
  });
});

test.describe("song sidebar references typeahead", () => {
  test.beforeEach(async ({ testApi, loginAs }) => {
    await testApi.seed("band");
    await loginAs(USERS.ava.email);
  });

  test("the suggestions float over the link input without moving it", async ({
    page,
  }) => {
    const s = await openSong(page, "Jam in A");
    await s.getByRole("button", { name: "Edit" }).click();
    await s.getByRole("button", { name: "Add row" }).click();
    const label = s.getByRole("combobox", { name: "Reference label" });
    const value = s.getByRole("textbox", { name: "Reference value" });
    await expect(value).toBeVisible();
    const before = await settledBox(value);

    await label.fill("tab");
    const list = s.getByRole("listbox", { name: "Suggested tags" });
    await expect(list.getByRole("option")).toHaveText(["Guitar tab"]);
    const popover = await settledBox(list);
    // e2e-snapshot-read: settledBox polls until the box stops moving before it returns
    expect(await settledBox(value)).toEqual(before);
    // The popover sits over the link input rather than pushing it down.
    expect(popover.y).toBeLessThan(before.y + before.height);
    expect(popover.y + popover.height).toBeGreaterThan(before.y);

    await label.press("ArrowDown");
    await label.press("Enter");
    await expect(label).toHaveValue("Guitar tab");
    await expect(list).toHaveCount(0);
    // e2e-snapshot-read: settledBox polls until the box stops moving before it returns
    expect(await settledBox(value)).toEqual(before);
  });
});
