import { SONGS, USERS, type BandSeedResult } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { WEB_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import { BAND } from "./api-media-helpers.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";
import {
  openGallery,
  seedGigMedia,
  tile,
  type MediaSeed,
} from "./media-gallery-helpers.js";

// Route stubs cannot intercept requests from a page controlled by the service worker (WebKit).
test.use({ serviceWorkers: "block" });

let seed: BandSeedResult;
let m: MediaSeed;
/** Drive ids of a.png and b.png in the band's root folder. */
let driveIds: Record<string, string>;
/** Gig media item ids of u1.png and u2.png. */
let mediaIds: Record<string, string>;

const fileViewer = (page: Page) => page.getByTestId("file-viewer");
const mediaViewer = (page: Page) => page.getByTestId("media-viewer");
const fileParam = (page: Page) => new URL(page.url()).searchParams.get("file");

async function expectFile(page: Page, id: string | null) {
  await expect.poll(() => fileParam(page)).toBe(id);
}

/** A horizontal finger drag across the viewer body; Chromium only. */
async function swipe(page: Page, dx: number) {
  await page.getByTestId("viewer-body").evaluate((el, delta) => {
    const box = el.getBoundingClientRect();
    const at = (x: number) =>
      new Touch({
        identifier: 1,
        target: el,
        clientX: x,
        clientY: box.top + 20,
      });
    const start = at(box.left + box.width / 2);
    el.dispatchEvent(
      new TouchEvent("touchstart", {
        bubbles: true,
        touches: [start],
        changedTouches: [start],
      }),
    );
    el.dispatchEvent(
      new TouchEvent("touchend", {
        bubbles: true,
        touches: [],
        changedTouches: [at(box.left + box.width / 2 + delta)],
      }),
    );
  }, dx);
}

/** Steps forward with the on-screen arrow, or the key where phones hide it. */
async function nextFile(page: Page, isMobile: boolean) {
  if (isMobile) await pressNextKey(page);
  else await fileViewer(page).getByTestId("viewer-next").click();
}

const focusIsInViewer = (page: Page) =>
  page.evaluate(() => !!document.activeElement?.closest("[data-viewer]"));

/** Presses ArrowRight once the viewer is mounted and holds focus, so its key listener is live. */
async function pressNextKey(page: Page) {
  await expect.poll(() => focusIsInViewer(page)).toBe(true);
  await page.keyboard.press("ArrowRight");
}

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(USERS.ava.email);
  m = await seedGigMedia(testApi, seed, { unsorted: ["u1.png", "u2.png"] });
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  driveIds = {};
  for (const name of ["a.png", "b.png"]) {
    const made = await m.fake.external({
      action: "add",
      name,
      parentId: root.folder.id,
      mimeType: "image/png",
      content: name,
    });
    driveIds[name] = made.id;
  }
  const media = await (
    await m.ava.get(`/bands/${BAND}/gigs/${m.gigId}/media`)
  ).json();
  mediaIds = Object.fromEntries(
    media.unsorted.map((i: { id: string; name: string }) => [i.name, i.id]),
  );
});

test("Files: the address bar follows the open file through swipe, reload and Back", async ({
  page,
  browserName,
}) => {
  await page.goto("/events");
  await page.goto("/files");
  const open = page.getByRole("button", { name: "Open a.png" });
  await open.press("Enter");
  await expect(fileViewer(page)).toHaveAccessibleName("a.png");
  await expectFile(page, driveIds["a.png"]!);

  if (browserName === "chromium") {
    await swipe(page, -200);
  } else {
    await pressNextKey(page);
  }
  await expect(fileViewer(page)).toHaveAccessibleName("b.png");
  await expectFile(page, driveIds["b.png"]!);

  await page.reload();
  await expect(fileViewer(page)).toHaveAccessibleName("b.png");

  await page.goBack();
  await expect(fileViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(open).toBeVisible();

  // Closing with the button pops the entry, so one more Back leaves Files.
  await open.press("Enter");
  await fileViewer(page).getByRole("button", { name: "Close viewer" }).click();
  await expect(fileViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(open).toBeFocused();
  await page.goBack();
  await expect(page).toHaveURL(/\/events/);
});

test("Files: focus stays in the viewer and Escape closes one layer at a time", async ({
  page,
}) => {
  await page.goto("/files");
  const open = page.getByRole("button", { name: "Open a.png" });
  await open.press("Enter");
  await expect(fileViewer(page)).toBeFocused();
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press("Tab");
    await expect.poll(() => focusIsInViewer(page)).toBe(true);
  }

  await page.getByTestId("viewer-menu").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(fileViewer(page)).toBeVisible();

  await page.getByTestId("viewer-menu").click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const dialog = page.getByRole("dialog", { name: /Rename/ });
  await expect(dialog).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(fileViewer(page)).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(fileViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(open).toBeFocused();
});

test("Files: the menu copies the address of the open file", async ({
  page,
  context,
  browserName,
}) => {
  test.skip(browserName !== "chromium", "clipboard read is Chromium only");
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/files");
  await page.getByRole("button", { name: "Open a.png" }).click();
  await page.getByTestId("viewer-menu").click();
  await page.getByRole("menuitem", { name: "Copy link" }).click();
  await expect(fileViewer(page).getByTestId("files-toast")).toHaveText(
    "Link copied",
  );
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
    `${WEB_URL}/files?file=${driveIds["a.png"]}`,
  );
});

test("gallery: the open item is linkable and Back returns to the gallery", async ({
  page,
  browserName,
}) => {
  await openGallery(page, m.gigId);
  await tile(page, "u1.png").getByTestId("media-open").click();
  await expectFile(page, mediaIds["u1.png"]!);
  if (browserName === "chromium") {
    await swipe(page, -200);
  } else {
    await pressNextKey(page);
  }
  await expect(page.getByTestId("viewer-name")).toHaveText("u2.png");
  await expectFile(page, mediaIds["u2.png"]!);

  await page.reload();
  await expect(page.getByTestId("viewer-name")).toHaveText("u2.png");
  await page.goBack();
  await expect(mediaViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(page.getByTestId("media-gallery")).toBeVisible();

  // A link opened cold closes in place.
  await page.goto(`/gigs/${m.gigId}/media?file=${mediaIds["u1.png"]}`);
  await expect(page.getByTestId("viewer-name")).toHaveText("u1.png");
  await page.keyboard.press("Escape");
  await expect(mediaViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(page.getByTestId("media-gallery")).toBeVisible();
});

test("gallery: the viewer menu renames, links a song and trashes", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await tile(page, "u1.png").getByTestId("media-open").click();
  const menu = page.getByTestId("viewer-menu");

  await menu.click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  const input = page.getByTestId("viewer-name-input");
  await expect(input).toBeFocused();
  await input.fill("discarded");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("viewer-name")).toHaveText("u1.png");
  await expect(mediaViewer(page)).toBeVisible();

  await menu.click();
  await page.getByRole("menuitem", { name: "Rename" }).click();
  await input.fill("renamed.png");
  await input.press("Enter");
  await expect(page.getByTestId("viewer-name")).toHaveText("renamed.png");

  await menu.click();
  await page.getByRole("menuitem", { name: "Link to song" }).click();
  const picker = page.getByTestId("song-picker");
  await expect(picker).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(picker).toHaveCount(0);
  await expect(mediaViewer(page)).toBeVisible();

  await menu.click();
  await page.getByRole("menuitem", { name: "Move to trash" }).click();
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Move to trash" })
    .click();
  await expect(mediaViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(tile(page, "renamed.png")).toHaveCount(0);
  await expect(tile(page, "u2.png")).toBeVisible();
});

test("a missing or trashed file id lands on the page underneath", async ({
  page,
}) => {
  await page.goto(`/gigs/${m.gigId}/media?file=nope`);
  await expect(tile(page, "u1.png")).toBeVisible();
  await expectFile(page, null);
  await expect(mediaViewer(page)).toHaveCount(0);

  await m.fake.external({ action: "trash", fileId: driveIds["a.png"]! });
  await page.goto(`/files?file=${driveIds["a.png"]}`);
  await expect(page.getByRole("button", { name: "Open b.png" })).toBeVisible();
  await expectFile(page, null);
  await expect(fileViewer(page)).toHaveCount(0);

  await page.goto(`/songs/${SONGS.skyline.id}?file=nope`);
  await expect(sheet(page).getByTestId("song-files")).toBeVisible();
  await expectFile(page, null);
  await expect(page.locator("[data-viewer]")).toHaveCount(0);
});

/** Links both root images and u1.png to Skyline Drive. */
async function linkSong() {
  for (const id of Object.values(driveIds)) {
    const res = await m.ava.put(`/bands/${BAND}/files/items/${id}/songs`, {
      data: { songIds: [SONGS.skyline.id] },
    });
    expect(res.status()).toBe(200);
  }
  const res = await m.ava.put(`/bands/${BAND}/media/items/song`, {
    data: { itemIds: [mediaIds["u1.png"]], songId: SONGS.skyline.id },
  });
  expect(res.status()).toBe(200);
}

test("song sheet: media and files are linkable and Back keeps the sheet", async ({
  page,
}) => {
  await linkSong();
  await openLibrary(page);
  await cards(page).filter({ hasText: SONGS.skyline.title }).click();
  const songPath = new RegExp(`/songs/${SONGS.skyline.id}`);
  // Next keeps the route left behind mounted and hidden, sheet included.
  const songSheet = sheet(page).filter({ visible: true });

  await songSheet.getByTestId("song-video").click();
  await expect(mediaViewer(page)).toBeVisible();
  await expectFile(page, mediaIds["u1.png"]!);
  await expect(page).toHaveURL(songPath);
  await page.reload();
  await expect(mediaViewer(page)).toBeVisible();
  await page.goBack();
  await expect(mediaViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(songSheet.getByTestId("song-files")).toBeVisible();

  const open = songSheet.getByRole("button", { name: "Open a.png" });
  await open.click();
  await expect(fileViewer(page)).toHaveAccessibleName("a.png");
  await expectFile(page, driveIds["a.png"]!);
  await pressNextKey(page);
  await expect(fileViewer(page)).toHaveAccessibleName("b.png");
  await expectFile(page, driveIds["b.png"]!);
  await page.reload();
  await expect(fileViewer(page)).toHaveAccessibleName("b.png");
  await page.goBack();
  await expect(fileViewer(page)).toHaveCount(0);
  await expectFile(page, null);

  // Escape peels the menu, then the viewer, then the sheet.
  await open.press("Enter");
  await page.getByTestId("viewer-menu").click();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(fileViewer(page)).toBeVisible();
  await expect(songSheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(fileViewer(page)).toHaveCount(0);
  await expect(songSheet).toBeVisible();
  await expect(open).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(songSheet).toBeHidden();
});

test("song sheet: Escape peels a viewer menu, then the media viewer, then the sheet", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "needs a hardware keyboard");
  await linkSong();
  await openLibrary(page);
  await cards(page).filter({ hasText: SONGS.skyline.title }).click();
  const songSheet = sheet(page).filter({ visible: true });
  await songSheet.getByTestId("song-video").click();
  await expect(mediaViewer(page)).toBeVisible();
  await expect.poll(() => focusIsInViewer(page)).toBe(true);
  await page.getByTestId("viewer-menu").click();
  await expect(page.getByRole("menu")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await expect(mediaViewer(page)).toBeVisible();
  await expect(songSheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(mediaViewer(page)).toHaveCount(0);
  await expect(songSheet).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(songSheet).toBeHidden();
});

test("gig drawer: a song file link reopens the drawer, the sheet and the file", async ({
  page,
  isMobile,
}) => {
  await linkSong();
  const gig = seed.gigs.upcomingClub;
  await page.goto(`/gigs/${gig.id}`);
  await page
    .getByRole("button", { name: `View ${SONGS.skyline.title}` })
    .click();
  const songSheet = page.getByRole("dialog", { name: SONGS.skyline.title });
  await songSheet.getByRole("button", { name: "Open a.png" }).click();
  await expect(fileViewer(page)).toHaveAccessibleName("a.png");
  await expectFile(page, driveIds["a.png"]!);
  const link = page.url();
  expect(new URL(link).pathname).toContain("/gigs/");
  expect(new URL(link).searchParams.get("song")).toBe(SONGS.skyline.id);

  await page.goBack();
  await expect(fileViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(songSheet).toBeVisible();

  // Pointer presses reach the viewer, above the sheet and drawer it came from.
  await songSheet.getByRole("button", { name: "Open a.png" }).click();
  await nextFile(page, isMobile);
  await expect(fileViewer(page)).toHaveAccessibleName("b.png");
  await fileViewer(page).getByRole("button", { name: "Close viewer" }).click();
  await expect(fileViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(songSheet).toBeVisible();

  await songSheet.getByTestId("song-video").click();
  await expectFile(page, mediaIds["u1.png"]!);
  await mediaViewer(page).getByTestId("viewer-menu").click();
  await expect(page.getByRole("menuitem", { name: "Copy link" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menu")).toHaveCount(0);
  await mediaViewer(page).getByRole("button", { name: "Close viewer" }).click();
  await expect(mediaViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  await expect(songSheet).toBeVisible();

  await page.goto("/events");
  await page.goto(link);
  await expect(fileViewer(page)).toHaveAccessibleName("a.png");
  await page.reload();
  await expect(fileViewer(page)).toHaveAccessibleName("a.png");
  await nextFile(page, isMobile);
  await expect(fileViewer(page)).toHaveAccessibleName("b.png");
  await page.keyboard.press("Escape");
  await expect(fileViewer(page)).toHaveCount(0);
  await expectFile(page, null);
  expect(new URL(page.url()).searchParams.get("song")).toBeNull();
  await expect(songSheet).toBeVisible();
  await expect(page.getByTestId("setlist-section")).toBeVisible();
});

test("gallery: the new song sheet opened from the viewer takes clicks and typing", async ({
  page,
}) => {
  await openGallery(page, m.gigId);
  await tile(page, "u1.png").getByTestId("media-open").click();
  await page.getByTestId("viewer-menu").click();
  await page.getByRole("menuitem", { name: "Link to song" }).click();
  await page.getByRole("button", { name: "Add a new song" }).click();

  // Real pointer presses fail on a sheet that the viewer or picker covers.
  const add = page.getByRole("dialog", { name: "New song to link" });
  const input = add.getByRole("textbox", { name: "Song link or search" });
  await input.click();
  await page.keyboard.type("Paper Lanterns");
  await expect(input).toHaveValue("Paper Lanterns");
  await add.getByRole("button", { name: "Enter manually" }).click();
  const artist = add.getByLabel("Artist");
  await artist.click();
  await page.keyboard.type("The Testers");
  await expect(artist).toHaveValue("The Testers");
  await add.getByRole("button", { name: "Done" }).click();

  await expect(add).toHaveCount(0);
  await expect(page.getByTestId("song-picker")).toHaveCount(0);
  await expect(mediaViewer(page)).toBeVisible();
  await expect
    .poll(async () => {
      const res = await m.ava.get(`/bands/${BAND}/gigs/${m.gigId}/media`);
      // A song link can move the item out of Unsorted into a folder.
      const { unsorted, folders } = await res.json();
      return [
        ...unsorted,
        ...folders.flatMap((f: { items: unknown[] }) => f.items),
      ].find((i: { id: string }) => i.id === mediaIds["u1.png"])?.songId;
    })
    .toBeTruthy();
});

test("gig drawer: a link to a deleted song lands on the drawer", async ({
  page,
}) => {
  const gone = await m.ava.delete(`/bands/${BAND}/songs/${SONGS.skyline.id}`);
  expect(gone.status()).toBe(200);

  await page.goto(
    `/gigs/${seed.gigs.upcomingClub.id}?song=${SONGS.skyline.id}&file=${driveIds["a.png"]}`,
  );
  await expect(page.getByTestId("setlist-section")).toBeVisible();
  await expectFile(page, null);
  expect(new URL(page.url()).searchParams.get("song")).toBeNull();
  await expect(page.getByRole("dialog", { name: "Song" })).toHaveCount(0);
  await expect(page.getByText("Could not load this song")).toHaveCount(0);
  await expect(page.locator("[data-viewer]")).toHaveCount(0);
});

/** A silent mono 16-bit WAV, small enough for the fake Drive's body limit. */
function silentWav(seconds: number, rate = 4000): Buffer {
  const data = Buffer.alloc(rate * seconds * 2);
  const header = Buffer.alloc(44);
  header.write("RIFF", 0);
  header.writeUInt32LE(36 + data.length, 4);
  header.write("WAVEfmt ", 8);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(rate, 24);
  header.writeUInt32LE(rate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write("data", 36);
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

test("Files: a mouse steps on and back from audio while arrow keys seek", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the arrow buttons show from desktop widths");
  const root = await (await m.ava.get(`/bands/${BAND}/files/folder`)).json();
  const add = { action: "add", parentId: root.folder.id };
  await m.fake.external({
    ...add,
    name: "c.wav",
    mimeType: "audio/wav",
    contentBase64: silentWav(8).toString("base64"),
  });
  await m.fake.external({
    ...add,
    name: "d.png",
    mimeType: "image/png",
    content: "d.png",
  });

  await page.goto("/files");
  await page.getByRole("button", { name: "Open b.png" }).click();
  const viewer = fileViewer(page);
  const next = viewer.getByTestId("viewer-next");
  const prev = viewer.getByTestId("viewer-prev");

  await next.click();
  await expect(viewer).toHaveAccessibleName("c.wav");
  const wave = viewer.getByRole("slider", { name: "Seek" });
  await expect(wave).toBeVisible({ timeout: 30_000 });
  await page.keyboard.press("ArrowRight");
  await expect(viewer.getByTestId("player-time")).toHaveText(/^0:05 \//);
  await expect(viewer).toHaveAccessibleName("c.wav");

  // The buttons sit beside the player, not over it.
  const [left, player, right] = await Promise.all(
    [prev, wave, next].map(async (l) => (await l.boundingBox())!),
  );
  expect(left!.x + left!.width).toBeLessThanOrEqual(player!.x);
  expect(right!.x).toBeGreaterThanOrEqual(player!.x + player!.width);

  await next.click();
  await expect(viewer).toHaveAccessibleName("d.png");
  await prev.click();
  await expect(viewer).toHaveAccessibleName("c.wav");
  await prev.click();
  await expect(viewer).toHaveAccessibleName("b.png");
});
