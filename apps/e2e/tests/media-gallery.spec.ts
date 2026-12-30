import type { BandSeedResult } from "@greenroom/db";
import { SONGS, USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { BAND } from "./api-media-helpers.js";
import {
  bar,
  barButton,
  openGallery,
  section,
  seedGigMedia,
  tile,
  type MediaSeed,
} from "./media-gallery-helpers.js";

// Route stubs cannot intercept requests from a page controlled by the service worker (WebKit).
test.use({ serviceWorkers: "block" });

let seed: BandSeedResult;
let m: MediaSeed;

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, {
    unsorted: ["u1.png", "u2.png", "clip.mp4"],
    folders: { Stage: ["s1.png"], Posed: [] },
  });
});

const mediaState = async () =>
  (await (await m.ava.get(`/bands/${BAND}/gigs/${m.gigId}/media`)).json()) as {
    unsorted: { id: string; name: string; songId: string | null }[];
    folders: {
      id: string;
      name: string;
      items: { id: string; name: string; songId: string | null }[];
    }[];
  };

test("strip opens the full view, close returns to the gig drawer", async ({
  page,
}) => {
  await page.goto(`/gigs/${m.gigId}`);
  const drawer = page.getByRole("dialog", { name: m.gigTitle }).last();
  await drawer.getByTestId("media-strip").click();
  await expect(page).toHaveURL(new RegExp(`/gigs/${m.gigId}/media$`));
  await expect(page.getByTestId("media-gallery")).toBeVisible();
  await page.getByTestId("media-close").click();
  await expect(page).toHaveURL(new RegExp(`/gigs/${m.gigId}$`));
  await expect(page.getByTestId("media-gallery")).toBeHidden();
  await expect(drawer).toBeVisible();
});

test("the Agenda dialog is not in the DOM under the full media page", async ({
  page,
}) => {
  await page.goto(`/gigs/${m.gigId}`);
  await page
    .getByRole("dialog", { name: m.gigTitle })
    .getByTestId("media-strip")
    .click();
  await expect(page.getByTestId("media-gallery")).toBeVisible();
  await expect(page.getByRole("dialog", { name: "Agenda" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Add event" })).toHaveCount(0);
});

test("back button returns to the gig", async ({ page }) => {
  await page.goto(`/gigs/${m.gigId}`);
  await page
    .getByRole("dialog", { name: m.gigTitle })
    .getByTestId("media-strip")
    .click();
  await expect(page.getByTestId("media-gallery")).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId("media-gallery")).toBeHidden();
  await expect(
    page.getByRole("dialog", { name: m.gigTitle }).last(),
  ).toBeVisible();
});

test("sections list Unsorted first, then folders, with a play badge and counts", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await expect(page.getByTestId("media-section")).toHaveCount(3);
  const names = await page
    .getByTestId("media-section")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-section")));
  expect(names).toEqual(["Unsorted", "Stage", "Posed"]);
  await expect(section(page, "Unsorted").getByTestId("media-tile")).toHaveCount(
    3,
  );
  await expect(
    tile(page, "clip.mp4").getByTestId("media-play-badge"),
  ).toBeVisible();
  await expect(section(page, "Posed")).toContainText("Empty folder");
});

test("empty Unsorted is hidden when folders exist", async ({ page }) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  for (const n of ["u1.png", "u2.png", "clip.mp4"]) {
    await tile(page, n).getByTestId("media-open").click();
  }
  await barButton(page, "Move to folder").click();
  await page.getByRole("button", { name: "Move to Stage" }).click();
  await expect(section(page, "Unsorted")).toHaveCount(0);
  await expect(section(page, "Stage").getByTestId("media-tile")).toHaveCount(4);
});

test("shift-click selects a range within a section", async ({ page }) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  const unsorted = section(page, "Unsorted");
  const names = await unsorted
    .getByTestId("media-tile")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-name")!));
  expect(names).toHaveLength(3);
  await tile(page, names[0]!).getByTestId("media-open").click();
  await tile(page, names[2]!)
    .getByTestId("media-open")
    .click({ modifiers: ["Shift"] });
  for (const n of names) {
    await expect(tile(page, n)).toHaveAttribute("data-selected", "true");
  }
  await expect(tile(page, "s1.png")).toHaveAttribute("data-selected", "false");
});

test("collapse, expand and jump between sections", async ({ page }) => {
  await openGallery(page, m.gigId);
  const unsorted = section(page, "Unsorted");
  await unsorted.getByTestId("section-toggle").click();
  await expect(unsorted.getByTestId("media-tile")).toHaveCount(0);
  await unsorted.getByTestId("section-toggle").click();
  await expect(unsorted.getByTestId("media-tile")).toHaveCount(3);
  // One pair of FABs jumps to the nearest section by scroll position.
  await expect(page.getByTestId("jump-up")).toBeDisabled();
  await page.getByTestId("jump-down").click();
  await expect(
    section(page, "Stage").getByTestId("section-toggle"),
  ).toBeInViewport();
  await expect(page.getByTestId("jump-up")).toBeEnabled();
  await page.getByTestId("jump-up").click();
  await expect(unsorted.getByTestId("section-toggle")).toBeInViewport();
  await expect(unsorted.getByTestId("section-up")).toHaveCount(0);
  // Collapsed state is not persisted.
  await unsorted.getByTestId("section-toggle").click();
  await page.reload();
  await expect(section(page, "Unsorted").getByTestId("media-tile")).toHaveCount(
    3,
  );
});

test("density toggle changes the layout and is remembered", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  const main = page.getByTestId("media-gallery").locator("main");
  await expect(main).toHaveAttribute("data-density", "large");
  await page.getByRole("radio", { name: "Compact previews" }).click();
  await expect(main).toHaveAttribute("data-density", "compact");
  await page.getByRole("radio", { name: "List" }).click();
  await expect(main).toHaveAttribute("data-density", "names");
  await expect(tile(page, "u1.png").getByTestId("media-thumb")).toBeVisible();
  await page.reload();
  await expect(
    page.getByTestId("media-gallery").locator("main"),
  ).toHaveAttribute("data-density", "names");
});

test("select, tap-to-place into a folder, select all and deselect all", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await tile(page, "u1.png").getByTestId("media-open").click();
  await tile(page, "u2.png").getByTestId("media-open").click();
  await expect(page.getByTestId("selection-count")).toHaveText("2");
  await expect(page.getByTestId("move-here")).toHaveCount(3);
  // A stray tap toggles instead of opening the viewer.
  await tile(page, "u2.png").getByTestId("media-open").click();
  await expect(page.getByTestId("selection-count")).toHaveText("1");
  await expect(page.getByTestId("media-viewer")).toHaveCount(0);

  await barButton(page, "Select all").click();
  await expect(page.getByTestId("selection-count")).toHaveText("4");
  await expect(barButton(page, "Deselect all")).toBeVisible();
  await barButton(page, "Deselect all").click();
  await expect(page.getByTestId("selection-count")).toHaveText("0");

  await tile(page, "u1.png").getByTestId("media-open").click();
  await tile(page, "u2.png").getByTestId("media-open").click();
  await section(page, "Posed").getByTestId("move-here").click();
  await expect(section(page, "Posed").getByTestId("media-tile")).toHaveCount(2);
  await expect(bar(page)).toHaveAttribute("data-visible", "false");
  await expect
    .poll(
      async () =>
        (await mediaState()).folders.find((f) => f.name === "Posed")!.items
          .length,
    )
    .toBe(2);
});

test("long press starts a selection", async ({ page }) => {
  await openGallery(page, m.gigId);
  const open = tile(page, "u1.png").getByTestId("media-open");
  const box = (await open.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(700);
  await page.mouse.up();
  await expect(page.getByTestId("selection-count")).toHaveText("1");
  await expect(tile(page, "u1.png")).toHaveAttribute("data-selected", "true");
  await expect(page.getByTestId("media-viewer")).toHaveCount(0);
});

test("move to folder through the action bar menu", async ({ page }) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await tile(page, "clip.mp4").getByTestId("media-open").click();
  await barButton(page, "Move to folder").click();
  await page.getByRole("button", { name: "Move to Posed" }).click();
  await expect(section(page, "Posed").getByTestId("media-tile")).toHaveCount(1);
  await expect
    .poll(
      async () =>
        (await mediaState()).folders.find((f) => f.name === "Posed")!.items
          .length,
    )
    .toBe(1);
});

test("tapping the name label renames inline", async ({ page }) => {
  await openGallery(page, m.gigId);
  const label = tile(page, "u1.png").getByTestId("media-name");
  const box = (await label.boundingBox())!;
  expect(box.height).toBeGreaterThanOrEqual(43);
  await label.click();
  const input = page.getByTestId("media-name-input");
  await input.fill("opener.png");
  await input.press("Enter");
  await expect(tile(page, "opener.png")).toBeVisible();
  await expect
    .poll(async () => (await mediaState()).unsorted.map((i) => i.name))
    .toContain("opener.png");
});

test("rename through the action bar needs exactly one item", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await tile(page, "u1.png").getByTestId("media-open").click();
  await tile(page, "u2.png").getByTestId("media-open").click();
  await expect(barButton(page, "Rename")).toHaveCount(0);
  await tile(page, "u2.png").getByTestId("media-open").click();
  await barButton(page, "Rename").click();
  const input = page.getByTestId("media-name-input");
  await input.fill("renamed.png");
  await input.press("Enter");
  await expect(tile(page, "renamed.png")).toBeVisible();
});

test("delete confirms and moves items to Drive trash", async ({ page }) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await tile(page, "u1.png").getByTestId("media-open").click();
  await tile(page, "u2.png").getByTestId("media-open").click();
  await barButton(page, "Delete").click();
  await expect(page.getByRole("alertdialog")).toContainText(
    "Move 2 items to Google Drive trash? You can restore them from Drive.",
  );
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(tile(page, "u1.png")).toBeVisible();
  await barButton(page, "Delete").click();
  await page.getByRole("button", { name: "Move to trash" }).click();
  await expect(tile(page, "u1.png")).toHaveCount(0);
  await expect
    .poll(async () => (await m.fake.byName("u1.png"))?.trashed)
    .toBe(true);
});

test("folders: create, rename, reorder and delete when empty", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await page.getByRole("button", { name: "Add media" }).click();
  await page.getByTestId("fab-action-new-folder").click();
  await page.getByLabel("Folder name").fill("Flyer");
  await page.getByRole("button", { name: "Create folder" }).click();
  await expect(section(page, "Flyer")).toBeVisible();

  await page.getByRole("button", { name: "Options for Flyer" }).click();
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click();
  await page.getByLabel("Folder name").fill("Posters");
  await page.getByRole("button", { name: "Rename", exact: true }).click();
  await expect(section(page, "Posters")).toBeVisible();

  await page.getByRole("button", { name: "Options for Posters" }).click();
  await page.getByRole("menuitem", { name: "Move up", exact: true }).click();
  await expect
    .poll(async () => (await mediaState()).folders.map((f) => f.name))
    .toEqual(["Stage", "Posters", "Posed"]);
  const names = await page
    .getByTestId("media-section")
    .evaluateAll((els) => els.map((e) => e.getAttribute("data-section")));
  expect(names).toEqual(["Unsorted", "Stage", "Posters", "Posed"]);

  await page.getByRole("button", { name: "Options for Stage" }).click();
  await expect(page.getByRole("menuitem", { name: /^Delete/ })).toHaveAttribute(
    "aria-disabled",
    "true",
  );
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Options for Posters" }).click();
  await page.getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(section(page, "Posters")).toHaveCount(0);
  await expect
    .poll(async () => (await mediaState()).folders.map((f) => f.name))
    .toEqual(["Stage", "Posed"]);
});

test("viewer opens, steps to the next item and offers a download link", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await tile(page, "u1.png").getByTestId("media-open").click();
  const viewer = page.getByTestId("media-viewer");
  await expect(viewer).toBeVisible();
  await expect(page.getByTestId("viewer-name")).toHaveText("u1.png");
  await expect(page.getByTestId("viewer-download")).toHaveAttribute(
    "href",
    /\/content\?download=1$/,
  );
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("viewer-name")).toHaveText("u2.png");
  await page.keyboard.press("ArrowRight");
  await expect(page.getByTestId("viewer-name")).toHaveText("clip.mp4");
  await expect(page.getByTestId("viewer-video")).toBeVisible();
  await page.keyboard.press("ArrowLeft");
  await expect(page.getByTestId("viewer-name")).toHaveText("u2.png");
  await page.getByRole("button", { name: "Close viewer" }).click();
  await expect(viewer).toHaveCount(0);
});

test("link to song lists setlist songs first and renames unrenamed items", async ({
  page,
}) => {
  const sl = await (
    await m.ava.get(`/bands/${BAND}/gigs/${m.gigId}/setlist`)
  ).json();
  const put = await m.ava.put(`/bands/${BAND}/setlists/${sl.id}/items`, {
    data: { songIds: [SONGS.lowTide.id] },
  });
  expect(put.ok()).toBe(true);

  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await tile(page, "u1.png").getByTestId("media-open").click();
  await barButton(page, "Link to song").click();
  const rows = page.getByTestId("song-pick-row");
  await expect(rows.first()).toBeVisible();
  await expect(rows.first()).toHaveAttribute("data-group", "setlist");
  await expect(rows.first()).toHaveAccessibleName(SONGS.lowTide.title);
  await rows.first().click();

  await expect(tile(page, "Low Tide.png")).toBeVisible();
  await expect(tile(page, "Low Tide.png").getByTestId("media-song")).toHaveText(
    SONGS.lowTide.title,
  );
  await expect
    .poll(async () => (await mediaState()).unsorted.map((i) => i.songId))
    .toContain(SONGS.lowTide.id);

  // A manually renamed item keeps its name.
  await tile(page, "u2.png").getByTestId("media-name").click();
  await page.getByTestId("media-name-input").fill("keep.png");
  await page.getByTestId("media-name-input").press("Enter");
  await expect(tile(page, "keep.png")).toBeVisible();
  await tile(page, "keep.png").getByTestId("media-open").click();
  await page.getByTestId("viewer-position").waitFor();
  await page
    .getByTestId("media-viewer")
    .getByRole("button", { name: "Link to song" })
    .click();
  await page.getByTestId("song-pick-row").first().click();
  await expect(page.getByTestId("viewer-song")).toHaveText(SONGS.lowTide.title);
  await expect(tile(page, "keep.png")).toBeVisible();
  await page.getByRole("button", { name: "Clear song" }).click();
  await expect(page.getByTestId("viewer-song")).toHaveCount(0);
});

test("a file removed from Drive shows the missing placeholder", async ({
  page,
}) => {
  const doomed = (await m.fake.byName("u2.png"))!;
  await m.fake.external({ action: "delete", fileId: doomed.id });
  await m.fake.poll();
  await openGallery(page, m.gigId);
  await expect(page.getByTestId("media-missing")).toContainText(
    "No longer in Drive",
  );
});

test("list view: name click renames, selection shows trailing circles", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await page.getByRole("radio", { name: "List" }).click();
  await tile(page, "u1.png").getByTestId("media-name").click();
  await expect(page.getByTestId("media-viewer")).toHaveCount(0);
  const input = page.getByTestId("media-name-input");
  await input.fill("listed.png");
  await input.press("Enter");
  await expect(tile(page, "listed.png")).toBeVisible();

  await page.getByTestId("select-fab").click();
  await expect(page.getByTestId("row-check")).toHaveCount(4);
  await expect(page.getByTestId("row-check").first()).toHaveAttribute(
    "data-checked",
    "false",
  );
  await tile(page, "listed.png").getByTestId("media-name").click();
  await expect(
    tile(page, "listed.png").getByTestId("row-check"),
  ).toHaveAttribute("data-checked", "true");
  await expect(page.getByTestId("selection-count")).toHaveText("1");
});

test("grid rename input stays in place and its focus ring is not covered", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  const label = tile(page, "u1.png").getByTestId("media-name");
  const before = (await label.locator("span").boundingBox())!;
  await label.click();
  const input = page.getByTestId("media-name-input");
  await expect(input).toBeFocused();
  const after = (await input.boundingBox())!;
  const preview = (await tile(page, "u1.png")
    .getByTestId("media-open")
    .boundingBox())!;
  expect(Math.abs(after.x - (before.x - 4))).toBeLessThanOrEqual(1);
  expect(after.y).toBeGreaterThanOrEqual(preview.y + preview.height - 1);
});

test("viewer name is click-to-rename", async ({ page }) => {
  await openGallery(page, m.gigId);
  await tile(page, "u1.png").getByTestId("media-open").click();
  await page.getByTestId("viewer-name").click();
  const input = page.getByTestId("viewer-name-input");
  await input.fill("viewed.png");
  await input.press("Enter");
  await expect(page.getByTestId("viewer-name")).toHaveText("viewed.png");
  await expect(page.getByTestId("media-viewer")).toBeVisible();
  await expect
    .poll(async () => (await mediaState()).unsorted.map((i) => i.name))
    .toContain("viewed.png");
});

test("select FAB toggles selection mode", async ({ page }) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await tile(page, "u1.png").getByTestId("media-open").click();
  await expect(page.getByTestId("selection-count")).toHaveText("1");
  await page.getByTestId("select-fab").click();
  await expect(tile(page, "u1.png")).toHaveAttribute("data-selected", "false");
  await expect(bar(page)).toHaveAttribute("data-visible", "false");
});

test("section jump arrows stay available in selecting mode", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await expect(page.getByTestId("jump-down")).toBeEnabled();
  await page.getByTestId("jump-down").click();
  await expect(
    section(page, "Stage").getByTestId("section-toggle"),
  ).toBeInViewport();
  await expect(page.getByTestId("jump-up")).toBeEnabled();
});

test("+ FAB offers Upload and New folder", async ({ page }) => {
  await openGallery(page, m.gigId);
  await page.getByRole("button", { name: "Add media" }).click();
  await expect(page.getByTestId("fab-action-upload")).toBeVisible();
  await expect(page.getByTestId("fab-action-new-folder")).toBeVisible();
  await expect(page.getByTestId("new-folder")).toHaveCount(0);
});

test("empty gallery shows one large upload button", async ({ page }) => {
  await openGallery(page, seed.gigs.pastBar.id);
  const empty = page.getByTestId("media-empty");
  await expect(empty).toBeVisible();
  const chooser = page.waitForEvent("filechooser");
  await empty.click();
  await chooser;
});

test("the picker hint and waiting notice cover each upload entry point", async ({
  page,
  isMobile,
}) => {
  await openGallery(page, seed.gigs.pastBar.id);
  page.on("filechooser", () => {});
  const hints = page
    .getByText("Large batches can take a minute")
    .filter({ visible: true });
  const notice = page.getByTestId("picker-notice");
  const input = page.getByTestId("media-file-input");
  await expect(hints).toHaveCount(1);

  // The waiting notice is for phones only; desktop never shows it.
  await page.getByTestId("media-empty").click();
  if (isMobile) {
    await expect(notice).toContainText("prepare the photos");
    await input.dispatchEvent("cancel");
  }
  await expect(notice).toHaveCount(0);

  await page.getByRole("button", { name: "Add media" }).click();
  await expect(hints).toHaveCount(2);
  await page.getByTestId("fab-action-upload").click();
  if (isMobile) {
    await expect(notice).toBeVisible();
    await notice.getByRole("button", { name: "Dismiss notice" }).click();
  }
  await expect(notice).toHaveCount(0);

  await page.getByTestId("media-empty").click();
  if (isMobile) await expect(notice).toBeVisible();
  await input.setInputFiles({
    name: "picked.png",
    mimeType: "image/png",
    buffer: Buffer.from("picked-image"),
  });
  await expect(notice).toHaveCount(0);
});

test("dragging a tile onto a folder section moves it; a selection moves together", async ({
  page,
}) => {
  // Every section fits on screen, so the drag never enters dnd-kit's auto-scroll band.
  const vp = page.viewportSize();
  if (vp) await page.setViewportSize({ width: vp.width, height: 1600 });
  await openGallery(page, m.gigId);
  const drag = async (name: string, target: string) => {
    const from = (await tile(page, name)
      .getByTestId("media-open")
      .boundingBox())!;
    const to = (await section(page, target)
      .getByTestId("media-section-header")
      .boundingBox())!;
    await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
    await page.mouse.down();
    await page.mouse.move(from.x + 30, from.y + 30, { steps: 5 });
    await page.mouse.move(to.x + 40, to.y + to.height / 2, { steps: 15 });
    await expect(section(page, target)).toHaveAttribute(
      "data-drop-over",
      "true",
    );
    await page.mouse.up();
  };
  await drag("u1.png", "Posed");
  await expect(section(page, "Posed").getByTestId("media-tile")).toHaveCount(1);
  await expect(page.getByTestId("media-viewer")).toHaveCount(0);
  await expect
    .poll(
      async () =>
        (await mediaState()).folders.find((f) => f.name === "Posed")!.items
          .length,
    )
    .toBe(1);

  await page.getByTestId("select-fab").click();
  await tile(page, "u2.png").getByTestId("media-open").click();
  await tile(page, "clip.mp4").getByTestId("media-open").click();
  await drag("u2.png", "Posed");
  await expect(section(page, "Posed").getByTestId("media-tile")).toHaveCount(3);
});

test("picking files offers Unsorted even when it has no items", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  for (const n of ["u1.png", "u2.png", "clip.mp4"]) {
    await tile(page, n).getByTestId("media-open").click();
  }
  await barButton(page, "Move to folder").click();
  await page.getByRole("button", { name: "Move to Stage" }).click();
  await expect(section(page, "Unsorted")).toHaveCount(0);
  await page.getByTestId("media-file-input").setInputFiles({
    name: "new.png",
    mimeType: "image/png",
    buffer: Buffer.from("new-image"),
  });
  await expect(section(page, "Unsorted")).toBeVisible();
});

test("uploading into an empty gallery shows an Unsorted section", async ({
  page,
}) => {
  await openGallery(page, seed.gigs.pastBar.id);
  await expect(page.getByTestId("media-empty")).toBeVisible();
  await page.getByTestId("media-file-input").setInputFiles({
    name: "first.png",
    mimeType: "image/png",
    buffer: Buffer.from("first-image"),
  });
  await expect(section(page, "Unsorted")).toBeVisible();
  await expect(tile(page, "first.png")).toBeVisible();
  await expect(page.getByTestId("upload-tray")).toHaveCount(0);
});

test("plus menu options sit above the FAB stack and are tappable", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await openGallery(page, m.gigId);
  await page.getByRole("button", { name: "Add media" }).click();
  for (const key of ["upload", "new-folder"]) {
    const option = page.getByTestId(`fab-action-${key}`);
    await expect(option).toBeVisible();
    const topmost = await option.evaluate((el) => {
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2,
      );
      return !!hit && el.contains(hit);
    });
    expect(topmost).toBe(true);
  }
  await page.getByTestId("fab-action-new-folder").click();
  await expect(page.getByLabel("Folder name")).toBeVisible();
});

const file = (name: string, seedNo = 1) => ({
  name,
  mimeType: "image/png",
  buffer: Buffer.from(`image-${name}-${seedNo}`),
});

/** Holds chunk PUTs until released so uploads stay in flight. */
async function holdChunks(page: Page) {
  let release!: () => void;
  const open = new Promise<void>((r) => (release = r));
  await page.route("**/bands/*/uploads/*", async (route) => {
    if (route.request().method() === "PUT") await open;
    await route.continue().catch(() => {});
  });
  return release;
}

test("Move here buttons line up for Unsorted and folders", async ({ page }) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("select-fab").click();
  await tile(page, "u1.png").getByTestId("media-open").click();
  const right = async (name: string) =>
    (await section(page, name).getByTestId("move-here").boundingBox())!;
  const a = await right("Unsorted");
  const b = await right("Stage");
  expect(Math.round(a.x + a.width)).toBe(Math.round(b.x + b.width));
});

test("tray Select all covers only the tray, and the tray hides once everything is placed", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  const release = await holdChunks(page);
  await page
    .getByTestId("media-file-input")
    .setInputFiles([file("a.png"), file("b.png", 2)]);
  await expect(page.getByTestId("upload-tray")).toBeVisible();
  await page.getByTestId("upload-select-all").click();
  await expect(page.getByTestId("selection-count")).toHaveText("2");
  await barButton(page, "Move to folder").click();
  await page.getByRole("button", { name: "Move to Stage" }).click();
  await expect(page.getByTestId("upload-tray")).toBeHidden();
  await expect(page.getByTestId("upload-batch")).toBeVisible();
  release();
});

test("tray Select all toggles to Deselect all and clears the selection", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  const release = await holdChunks(page);
  await page
    .getByTestId("media-file-input")
    .setInputFiles([file("a.png"), file("b.png", 2)]);
  await expect(page.getByTestId("upload-tray")).toBeVisible();
  const trayButton = page.getByTestId("upload-select-all");
  await trayButton.click();
  await expect(page.getByTestId("selection-count")).toHaveText("2");
  await expect(trayButton).toHaveText("Deselect all");
  await trayButton.click();
  await expect(page.getByTestId("selection-count")).toHaveText("0");
  await expect(trayButton).toHaveText("Select all");
  release();
});

test("an upload in flight shows a global indicator off the media page that links back", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  const release = await holdChunks(page);
  await page
    .getByTestId("media-file-input")
    .setInputFiles([file("a.png"), file("b.png", 2)]);
  await expect(page.getByTestId("global-upload-indicator")).toHaveCount(0);
  await page.getByTestId("media-close").click();
  const chip = page.getByTestId("global-upload-indicator");
  await expect(chip).toBeVisible();
  // Leave the gig drawer first; a modal drawer treats outside taps as dismissals.
  await page
    .locator("[data-vaul-drawer]")
    .getByRole("button", { name: "Close", exact: true })
    .click();
  await expect(page).toHaveURL(/\/events/);
  await expect(page.getByTestId("global-upload-text")).toHaveText(
    "Uploading 1 of 2",
  );
  await chip.click();
  await expect(page).toHaveURL(new RegExp(`/gigs/${m.gigId}/media$`));
  await expect(chip).toHaveCount(0);
  await page.getByTestId("media-close").click();
  release();
  await expect(chip).toHaveCount(0);
});

test("finished uploads file into the gallery and do not return to the tray after a reload", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await page.getByTestId("media-file-input").setInputFiles(file("kept.png"));
  await expect(tile(page, "kept.png")).toBeVisible();
  await expect(page.getByTestId("upload-tray")).toHaveCount(0);
  await page.reload();
  await expect(page.getByTestId("media-gallery")).toBeVisible();
  await expect(tile(page, "kept.png")).toBeVisible();
  await expect(page.getByTestId("upload-tray")).toHaveCount(0);
});
