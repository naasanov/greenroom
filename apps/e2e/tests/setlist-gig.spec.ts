import type { BandSeedResult } from "@greenroom/db";
import { SONGS, USERS } from "@greenroom/db";
import type { Locator, Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { agendaCard } from "./agenda-helpers.js";
import { closeSideDrawer, sideDrawerOf } from "./events-helpers.js";
import { apiAs, chooseSort } from "./library-helpers.js";

const AVA = USERS.ava.email;
let seed: BandSeedResult;

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(AVA);
});

const rows = (page: Page) => page.getByTestId("setlist-row");
const total = (page: Page) => page.getByTestId("setlist-total");
/** The summary note for songs without a length; compact below 640px. */
const noLength = (page: Page, n: number) =>
  (page.viewportSize()?.width ?? 1280) < 640
    ? `${n} no length`
    : `${n} without a length`;
const libraryRow = (page: Page, title: string) =>
  page.getByTestId("library-picker").getByRole("button", { name: title });
const rowTitles = async (page: Page) =>
  (await rows(page).locator("span.font-semibold").allTextContents()).map((t) =>
    t.trim(),
  );

async function openGig(page: Page, gig: { id: string; title: string }) {
  await page.goto(`/gigs/${gig.id}`);
  await expect(page.getByTestId("setlist-section")).toBeVisible();
}

const librarySide = (page: Page) =>
  page.locator('aside[aria-label="Music Library"]');

/** Waits for a drawer that rises from the bottom to finish its slide. */
async function expectRisen(page: Page, side: Locator) {
  const viewport = page.viewportSize()!;
  await expect(async () => {
    const box = (await side.boundingBox())!;
    expect(Math.abs(box.y + box.height - viewport.height)).toBeLessThan(2);
  }).toPass();
}

async function openLibrary(page: Page) {
  await page.getByRole("button", { name: "Edit setlist" }).click();
  await expect(page.getByTestId("library-picker")).toBeVisible();
  // Drag tests measure rows right after opening, so wait out the slide on desktop.
  if (await librarySide(page).count()) {
    await expectRisen(page, librarySide(page));
  }
}

async function closeLibrary(page: Page) {
  await closeSideDrawer(sideDrawerOf(page.getByTestId("library-picker")));
  await expect(page.getByTestId("library-picker")).toBeHidden();
}

/** Puts these songs on a gig's setlist through the API. */
async function fillSetlist(
  testApi: Parameters<typeof apiAs>[0],
  gigId: string,
  songIds: string[],
) {
  const api = await apiAs(testApi, AVA);
  const bandId = seed.bands.nightOwls.id;
  const sl = await (
    await api.get(`/bands/${bandId}/gigs/${gigId}/setlist`)
  ).json();
  const res = await api.put(`/bands/${bandId}/setlists/${sl.id}/items`, {
    data: { songIds },
  });
  expect(res.ok()).toBe(true);
  await api.dispose();
  return sl.id as string;
}

test("empty setlist is one Add songs button that opens the library", async ({
  page,
}) => {
  await openGig(page, seed.gigs.tentative);
  const empty = page.getByTestId("setlist-empty");
  await expect(empty).toHaveText("Add songs");
  await expect(
    page.getByRole("button", { name: "Edit setlist" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Copy from a gig" }),
  ).toHaveCount(0);
  await expect(total(page)).toHaveCount(0);
  await empty.click();
  await expect(page.getByTestId("library-picker")).toBeVisible();
});

test("clicking Edit focuses the library search field", async ({ page }) => {
  await openGig(page, seed.gigs.upcomingClub);
  await page.getByRole("button", { name: "Edit setlist" }).click();
  await expect(
    page.getByRole("searchbox", { name: "Search the library" }),
  ).toBeFocused();
});

test("editing a song's duration in the sheet refreshes the setlist row and total", async ({
  page,
}) => {
  await openGig(page, seed.gigs.upcomingClub);
  const row = rows(page).first();
  const title = (await row.locator("span.font-semibold").innerText()).trim();
  const before = await total(page).innerText();
  await row.getByTestId("setlist-row-open").click();
  const sheet = page.getByRole("dialog", { name: title });
  await sheet.getByRole("button", { name: "Edit", exact: true }).click();
  await sheet.getByLabel("Duration").fill("59:59");
  await sheet.getByRole("button", { name: "Save", exact: true }).click();
  await expect(row).toContainText("59:59");
  await expect(total(page)).not.toHaveText(before);
});

test("the library drawer rises from the bottom and swaps to gigs in place", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "The bottom-anchored aside is the desktop layout");
  await openGig(page, seed.gigs.tentative);
  // Rising is a transition on `translate`, which must start when the drawer opens.
  await librarySide(page).evaluate((el) => {
    el.addEventListener("transitionstart", (e) => {
      if (
        e.target === el &&
        (e as TransitionEvent).propertyName === "translate"
      ) {
        el.setAttribute("data-rose", "");
      }
    });
  });
  await openLibrary(page);

  const side = librarySide(page);
  await expect(side).toHaveAttribute("data-state", "open");
  await expect(side).toHaveAttribute("data-rose", "");
  await expectRisen(page, side);

  const copy = page
    .getByTestId("library-picker")
    .getByRole("button", { name: "Copy from a gig" });
  await expect(copy).toBeVisible();
  const field = page.getByRole("searchbox", { name: "Search the library" });
  expect((await copy.boundingBox())!.height).toBeLessThanOrEqual(
    (await field.boundingBox())!.height,
  );
  await expect(copy).toHaveText("");

  // The panel stays put while its content swaps: no second slide-in.
  await side.evaluate((el) => {
    el.removeAttribute("data-rose");
    el.setAttribute("data-same-panel", "");
  });
  await copy.click();
  await expect(page.getByTestId("history-picker")).toBeVisible();
  await expect(page.getByTestId("library-picker")).toBeHidden();
  const history = page.locator('aside[aria-label="Copy from a gig"]');
  await expect(history).toHaveAttribute("data-state", "open");
  await expect(history).toHaveAttribute("data-same-panel", "");
  await expect(history).not.toHaveAttribute("data-rose", "");
  await history
    .getByRole("button", { name: "Back to the music library" })
    .click();
  await expect(page.getByTestId("library-picker")).toBeVisible();
  await expect(page.getByTestId("history-picker")).toBeHidden();
  await expect(librarySide(page)).toHaveAttribute("data-state", "open");
});

test("tapping library rows adds and removes songs with check marks", async ({
  page,
}) => {
  await openGig(page, seed.gigs.tentative);
  await openLibrary(page);

  const skyline = libraryRow(page, "Skyline Drive");
  const planes = libraryRow(page, "Paper Planes");
  await skyline.click();
  await expect(skyline).toHaveAttribute("aria-pressed", "true");
  await expect(rows(page)).toHaveCount(1);
  await planes.click();
  await expect(planes).toHaveAttribute("aria-pressed", "true");
  await expect(rows(page)).toHaveCount(2);

  // A rapid third and fourth tap keeps order.
  await libraryRow(page, "Low Tide").click();
  await libraryRow(page, "Red Line").click();
  await expect(rows(page)).toHaveCount(4);

  await skyline.click();
  await expect(skyline).toHaveAttribute("aria-pressed", "false");
  await expect(rows(page)).toHaveCount(3);

  await closeLibrary(page);
  await expect
    .poll(() => rowTitles(page))
    .toEqual(["Paper Planes", "Low Tide", "Red Line"]);

  // Survives a reload.
  await page.reload();
  await expect(rows(page)).toHaveCount(3);
  await expect
    .poll(() => rowTitles(page))
    .toEqual(["Paper Planes", "Low Tide", "Red Line"]);
});

test("the library picker sorts songs and shares the Music Library sort", async ({
  page,
}) => {
  await openGig(page, seed.gigs.tentative);
  await openLibrary(page);
  await expect(
    page.getByRole("searchbox", { name: "Search the library" }),
  ).toBeFocused();

  const names = async () =>
    (
      await page
        .getByTestId("library-picker")
        .getByRole("list", { name: "Library songs" })
        .getByRole("button")
        .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label")))
    ).filter((n): n is string => !!n);

  await chooseSort(page, "Title A-Z");
  await expect.poll(names).toEqual([...(await names())].sort());
  const byTitle = await names();

  await chooseSort(page, "Artist A-Z");
  await expect.poll(names).not.toEqual(byTitle);
  expect((await names()).length).toBe(byTitle.length);

  await closeLibrary(page);
  await page.goto("/library");
  await expect(page.getByRole("button", { name: "Sort songs" })).toHaveText(
    /Artist A-Z/,
  );
});

test("running total counts songs, minutes and songs without a length", async ({
  page,
}) => {
  await openGig(page, seed.gigs.upcomingClub);
  await expect(rows(page)).toHaveCount(5);
  await expect(total(page)).toHaveText(
    `5 songs · 11 min · ${noLength(page, 2)}`,
  );
});

test("Open references is an open icon, not a link icon", async ({ page }) => {
  await openGig(page, seed.gigs.upcomingClub);
  const button = page.getByRole("button", { name: "Open references" });
  await expect(button.locator("svg.lucide-external-link")).toBeVisible();
  await expect(button.locator("svg.lucide-link-2")).toHaveCount(0);
});

test("removing a row updates the list and the total", async ({ page }) => {
  await openGig(page, seed.gigs.upcomingClub);
  await expect(rows(page)).toHaveCount(5);
  await page.getByRole("button", { name: "Remove Original One" }).click();
  await expect(rows(page)).toHaveCount(4);
  await expect(total(page)).toHaveText(
    `4 songs · 11 min · ${noLength(page, 1)}`,
  );
  await page.reload();
  await expect(rows(page)).toHaveCount(4);
});

test("a row can be reordered with the keyboard", async ({ page, isMobile }) => {
  test.skip(isMobile, "Keyboard reorder is a desktop path");
  await openGig(page, seed.gigs.upcomingClub);
  await expect(rows(page)).toHaveCount(5);
  const handle = page.getByRole("button", { name: "Reorder Skyline Drive" });
  await handle.focus();
  await page.keyboard.press("Space");
  await expect(handle).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(250);
  const saved = page.waitForResponse(
    (r) => r.request().method() === "PUT" && r.url().includes("/items"),
  );
  await page.keyboard.press("Space");
  await expect
    .poll(async () => (await rowTitles(page)).slice(0, 2))
    .toEqual(["Midnight Train", "Skyline Drive"]);
  await saved;
  await page.reload();
  await expect(rows(page)).toHaveCount(5);
  await expect
    .poll(async () => (await rowTitles(page)).slice(0, 2))
    .toEqual(["Midnight Train", "Skyline Drive"]);
});

/** Resolves once the element's box is identical on two reads a few frames apart. */
async function expectStill(locator: Locator) {
  let last = "";
  await expect(async () => {
    const box = JSON.stringify(await locator.boundingBox());
    await locator
      .page()
      .evaluate(
        () =>
          new Promise<void>((r) =>
            requestAnimationFrame(() => requestAnimationFrame(() => r())),
          ),
      );
    const still = box === last;
    last = box;
    expect(still).toBe(true);
  }).toPass();
}

test("a row can be reordered by dragging its handle", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Pointer drag is covered on desktop");
  await openClubGig(page, 5);
  // Centre the list so the drop point is far from the drawer's auto-scroll edge bands.
  await rows(page)
    .nth(2)
    .evaluate((el) => el.scrollIntoView({ block: "center" }));
  const handle = page.getByRole("button", { name: "Reorder Skyline Drive" });
  await expectStill(handle);
  const from = (await handle.boundingBox())!;
  const target = (await rows(page).nth(2).boundingBox())!;
  const bodyBox = (await (await drawerBody(page)).asElement()!.boundingBox())!;
  const dropY = target.y + target.height - 8;
  expect(dropY).toBeGreaterThan(bodyBox.y + bodyBox.height * 0.1);
  expect(dropY).toBeLessThan(bodyBox.y + bodyBox.height * 0.9);
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, target.y + target.height - 8, {
    steps: 12,
  });
  // The source row's handle stays fully visible while its overlay is dragged.
  await expect(handle).toBeVisible();
  await expect(
    page.locator('[data-testid="target-row"]', { has: handle }),
  ).toHaveCSS("opacity", "1");
  await page.mouse.up();
  // No drop animation: the overlay is gone as soon as the pointer is released.
  await expect(page.locator('body > div[style*="z-index: 200"]')).toHaveCount(
    0,
  );
  await expect
    .poll(async () => (await rowTitles(page)).slice(0, 3))
    .toEqual(["Midnight Train", "Paper Planes", "Skyline Drive"]);
});

/** Songs created through the API so a gig setlist is long enough to scroll. */
async function longSetlist(
  testApi: Parameters<typeof apiAs>[0],
  gigId: string,
  count: number,
) {
  const api = await apiAs(testApi, AVA);
  const bandId = seed.bands.nightOwls.id;
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const res = await api.post(`/bands/${bandId}/songs`, {
      data: { title: `Long Song ${String(i).padStart(2, "0")}`, force: true },
    });
    expect(res.status(), await res.text()).toBe(201);
    ids.push((await res.json()).id);
  }
  await api.dispose();
  await fillSetlist(testApi, gigId, ids);
}

/** The event drawer body: the nearest vertically scrollable ancestor of the setlist. */
const drawerBody = (page: Page) =>
  page.getByTestId("setlist-section").evaluateHandle((el) => {
    let n: HTMLElement | null = el.parentElement;
    while (n && !/(auto|scroll)/.test(getComputedStyle(n).overflowY)) {
      n = n.parentElement;
    }
    return n!;
  });

/** Opens the club gig from the agenda, waits for its setlist rows and for the drawer to stop sliding. */
async function openClubGig(page: Page, rowCount: number) {
  await page.goto("/events");
  const card = agendaCard(page, seed.gigs.upcomingClub.title);
  await expect(card).toBeVisible({ timeout: 45_000 });
  await card.click();
  await expect(rows(page)).toHaveCount(rowCount, { timeout: 45_000 });
  // Measure only after the drawer's slide-up has settled.
  const drawer = page.locator("[data-vaul-drawer]:not([data-exiting])");
  let last = -1;
  await expect(async () => {
    const y = (await drawer.boundingBox())!.y;
    const settled = y === last;
    last = y;
    expect(settled).toBe(true);
  }).toPass();
}

const openLongGig = (page: Page) => openClubGig(page, 30);

test("dropping a row near the top edge leaves the drawer scroll where it was", async ({
  page,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "Pointer drag is covered on desktop");
  await longSetlist(testApi, seed.gigs.upcomingClub.id, 30);
  await openLongGig(page);
  const body = await drawerBody(page);
  const bodyBox = (await body.asElement()!.boundingBox())!;
  // Park mid-list so a jump to either end is visible.
  await body.evaluate((el) => {
    const b = el as HTMLElement;
    b.scrollTop = (b.scrollHeight - b.clientHeight) / 2;
  });
  const handle = page.getByRole("button", { name: "Reorder Long Song 15" });
  await handle.scrollIntoViewIfNeeded();
  const from = (await handle.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, bodyBox.y + 20, { steps: 20 });
  await page.waitForTimeout(300);
  // Read the offset in the same task as the release, before any drop handling.
  await body.evaluate((el) => {
    const w = window as unknown as { __atDrop?: number };
    document.addEventListener(
      "mouseup",
      () => (w.__atDrop = (el as HTMLElement).scrollTop),
      { capture: true, once: true },
    );
  });
  await page.mouse.up();
  const atDrop = await page.evaluate(
    () => (window as unknown as { __atDrop: number }).__atDrop,
  );
  for (let i = 0; i < 10; i++) {
    expect(await body.evaluate((el) => (el as HTMLElement).scrollTop)).toBe(
      atDrop,
    );
    await page.waitForTimeout(100);
  }
  await expect
    .poll(async () => (await rowTitles(page)).indexOf("Long Song 15"))
    .toBeLessThan(15);
});

test("holding a dragged row near the drawer's bottom edge scrolls it", async ({
  page,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "Pointer drag is covered on desktop");
  await longSetlist(testApi, seed.gigs.upcomingClub.id, 30);
  await openLongGig(page);
  const body = await drawerBody(page);
  const scrollTop = () => body.evaluate((el) => (el as HTMLElement).scrollTop);
  await body.evaluate((el) => {
    (el as HTMLElement).scrollTop = 0;
  });
  const handle = page.getByRole("button", { name: "Reorder Long Song 00" });
  const from = (await handle.boundingBox())!;
  const bodyBox = (await body.asElement()!.boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, bodyBox.y + bodyBox.height - 24, {
    steps: 20,
  });
  // A still pointer in the edge zone keeps scrolling until it leaves.
  await expect.poll(scrollTop).toBeGreaterThan(100);
  const first = await scrollTop();
  await expect.poll(scrollTop).toBeGreaterThan(first);
  await page.mouse.up();
});

test("rows settle without bouncing after a drop", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Pointer drag is covered on desktop");
  await page.setViewportSize({ width: 1400, height: 800 });
  await openGig(page, seed.gigs.upcomingClub);
  await expect(rows(page)).toHaveCount(5);
  const handle = page.getByRole("button", { name: "Reorder Skyline Drive" });
  const from = (await handle.boundingBox())!;
  const target = (await rows(page).nth(2).boundingBox())!;
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2);
  await page.mouse.down();
  await page.mouse.move(from.x + 10, target.y + target.height - 8, {
    steps: 12,
  });
  await page.waitForTimeout(300);
  // After release every frame must already show the final order, at rest.
  const frames = page.evaluate(
    () =>
      new Promise<{ order: string[]; moving: boolean }[]>((resolve) => {
        const out: { order: string[]; moving: boolean }[] = [];
        const tick = () => {
          const els = [
            ...document.querySelectorAll<HTMLElement>(
              '[data-testid="target-row"]',
            ),
          ];
          out.push({
            order: els.map((e) => e.dataset.itemId ?? ""),
            moving: els.some(
              (e) => e.style.transform !== "" && e.style.transform !== "none",
            ),
          });
          if (out.length < 20) requestAnimationFrame(tick);
          else resolve(out);
        };
        requestAnimationFrame(tick);
      }),
  );
  await page.mouse.up();
  const seen = await frames;
  const final = seen[seen.length - 1]!.order;
  const settled = seen.slice(2);
  expect(settled.every((f) => f.order.join() === final.join())).toBe(true);
  expect(settled.some((f) => f.moving)).toBe(false);
});

test("a library song dragged over the setlist highlights it and appends on drop", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Drag from the library is desktop only");
  // Library drag needs the side layout, which requires a viewport of 1280px or more.
  await page.setViewportSize({ width: 1400, height: 800 });
  await openGig(page, seed.gigs.upcomingClub);
  await expect(rows(page)).toHaveCount(5);
  const before = await rowTitles(page);
  await openLibrary(page);

  const target = page.getByTestId("target-setlist");
  await rows(page).nth(1).scrollIntoViewIfNeeded();
  const source = (await libraryRow(page, "Harbor Lights").boundingBox())!;
  const second = (await rows(page).nth(1).boundingBox())!;
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(source.x + 20, source.y + 20, { steps: 4 });
  await expect(target).not.toHaveAttribute("data-drop-active", "true");
  await page.mouse.move(second.x + second.width / 2, second.y + 8, {
    steps: 14,
  });
  await expect(target).toHaveAttribute("data-drop-active", "true");
  // No gap, placeholder row or row shifting while hovering.
  await expect(rows(page)).toHaveCount(5);
  await expect(page.getByTestId("drop-gap")).toHaveCount(0);
  await page.mouse.up();
  await expect(target).not.toHaveAttribute("data-drop-active", "true");
  // The overlay does not fly back to the library row after the drop.
  await expect(page.locator('body > div[style*="z-index: 200"]')).toHaveCount(
    0,
  );

  await expect(rows(page)).toHaveCount(6);
  await expect
    .poll(() => rowTitles(page))
    .toEqual([...before, "Harbor Lights"]);
  await expect(libraryRow(page, "Harbor Lights")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await page.reload();
  await expect(rows(page)).toHaveCount(6);
  await expect
    .poll(() => rowTitles(page))
    .toEqual([...before, "Harbor Lights"]);
});

test("at 1280px the library sits beside the setlist and drag appends", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Drag from the library is desktop only");
  await page.setViewportSize({ width: 1280, height: 800 });
  await openGig(page, seed.gigs.upcomingClub);
  await expect(rows(page)).toHaveCount(5);
  const before = await rowTitles(page);
  await openLibrary(page);

  // The library is a separate panel left of the setlist, fully on screen.
  const lib = (await librarySide(page).boundingBox())!;
  const list = (await page.getByTestId("target-setlist").boundingBox())!;
  expect(lib.x).toBeGreaterThanOrEqual(0);
  expect(lib.x + lib.width).toBeLessThanOrEqual(list.x);
  await expect(rows(page).first()).toBeVisible();

  const source = (await libraryRow(page, "Harbor Lights").boundingBox())!;
  const second = (await rows(page).nth(1).boundingBox())!;
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(source.x + 20, source.y + 20, { steps: 4 });
  await page.mouse.move(second.x + second.width / 2, second.y + 8, {
    steps: 14,
  });
  await page.mouse.up();
  await expect(rows(page)).toHaveCount(6);
  await expect
    .poll(() => rowTitles(page))
    .toEqual([...before, "Harbor Lights"]);
});

test("dropping a library song outside the setlist adds nothing", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Drag from the library is desktop only");
  // Library drag needs the side layout, which requires a viewport of 1280px or more.
  await page.setViewportSize({ width: 1400, height: 800 });
  await openGig(page, seed.gigs.upcomingClub);
  await expect(rows(page)).toHaveCount(5);
  await openLibrary(page);

  const target = page.getByTestId("target-setlist");
  const source = (await libraryRow(page, "Harbor Lights").boundingBox())!;
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(source.x + 20, source.y + 20, { steps: 4 });
  await page.mouse.move(source.x + 40, source.y + 40, { steps: 4 });
  await expect(target).not.toHaveAttribute("data-drop-active", "true");
  await page.mouse.up();

  await page.waitForTimeout(300);
  await expect(rows(page)).toHaveCount(5);
  await expect(libraryRow(page, "Harbor Lights")).toHaveAttribute(
    "aria-pressed",
    "false",
  );
});

test("a library song can be dropped at the end of an empty setlist", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "Drag from the library is desktop only");
  // Library drag needs the side layout, which requires a viewport of 1280px or more.
  await page.setViewportSize({ width: 1400, height: 800 });
  await openGig(page, seed.gigs.tentative);
  await openLibrary(page);
  await libraryRow(page, "Skyline Drive").scrollIntoViewIfNeeded();
  const source = (await libraryRow(page, "Skyline Drive").boundingBox())!;
  const zone = (await page.getByTestId("setlist-empty").boundingBox())!;
  await page.mouse.move(
    source.x + source.width / 2,
    source.y + source.height / 2,
  );
  await page.mouse.down();
  await page.mouse.move(source.x + 20, source.y + 20, { steps: 4 });
  await page.mouse.move(zone.x + zone.width / 2, zone.y + zone.height / 2, {
    steps: 14,
  });
  await expect(page.getByTestId("target-setlist")).toHaveAttribute(
    "data-drop-active",
    "true",
  );
  await page.mouse.up();
  await expect(rows(page)).toHaveCount(1);
  await expect.poll(() => rowTitles(page)).toEqual(["Skyline Drive"]);
});

test.describe("copy from a gig", () => {
  test.beforeEach(async ({ testApi }) => {
    await fillSetlist(testApi, seed.gigs.pastBar.id, [
      SONGS.redLine.id,
      SONGS.harborLights.id,
    ]);
    await fillSetlist(testApi, seed.gigs.pastFestival.id, [SONGS.jamInA.id]);
  });

  async function openHistory(page: Page) {
    await openLibrary(page);
    await page
      .getByTestId("library-picker")
      .getByRole("button", { name: "Copy from a gig" })
      .click();
    await expect(page.getByTestId("history-picker")).toBeVisible();
  }

  test("lists gigs newest first and filters by search", async ({ page }) => {
    await openGig(page, seed.gigs.tentative);
    await openHistory(page);
    const entries = page.getByTestId("history-entry");
    await expect(entries).toHaveCount(3);
    await expect(entries.nth(0)).toContainText("Club Meridian");
    await expect(entries.nth(0)).toContainText("5 songs");
    await expect(entries.nth(1)).toContainText("The Rusty Anchor");
    await expect(entries.nth(1)).toContainText("2 songs");
    await expect(entries.nth(2)).toContainText("Summer Fest");
    await page.getByLabel("Search gigs").fill("Riverside");
    await expect(entries).toHaveCount(1);
    await expect(entries.first()).toContainText("Summer Fest");
  });

  test("a row expands to preview its songs without copying", async ({
    page,
  }) => {
    await openGig(page, seed.gigs.tentative);
    await openHistory(page);
    await page
      .getByRole("button", { name: /Preview songs in The Rusty Anchor/ })
      .click();
    const preview = page.getByTestId("history-preview");
    await expect(preview).toContainText("Red Line");
    await expect(preview).toContainText("Harbor Lights");
    await expect(page.getByTestId("history-picker")).toBeVisible();
  });

  test("into an empty setlist copies without asking", async ({ page }) => {
    await openGig(page, seed.gigs.tentative);
    await openHistory(page);
    await page
      .getByTestId("history-entry")
      .filter({ hasText: "The Rusty Anchor" })
      .click();
    await expect(rows(page)).toHaveCount(2);
    await expect
      .poll(() => rowTitles(page))
      .toEqual(["Red Line", "Harbor Lights"]);
    await expect(total(page)).toHaveText(`2 songs · ${noLength(page, 2)}`);
  });

  test("into a filled setlist asks, and Replace swaps the songs", async ({
    page,
  }) => {
    await openGig(page, seed.gigs.upcomingClub);
    await expect(rows(page)).toHaveCount(5);
    await openHistory(page);
    await page.getByTestId("history-entry").first().click();
    const ask = page.getByRole("alertdialog");
    await expect(ask).toBeVisible();
    await ask.getByRole("button", { name: "Replace" }).click();
    await expect(rows(page)).toHaveCount(2);
    await expect
      .poll(() => rowTitles(page))
      .toEqual(["Red Line", "Harbor Lights"]);
  });

  test("into a filled setlist, Add to end appends", async ({ page }) => {
    await openGig(page, seed.gigs.upcomingClub);
    await expect(rows(page)).toHaveCount(5);
    await openHistory(page);
    await page.getByTestId("history-entry").first().click();
    await page
      .getByRole("alertdialog")
      .getByRole("button", { name: "Add to end" })
      .click();
    await expect(rows(page)).toHaveCount(7);
    expect((await rowTitles(page)).slice(5)).toEqual([
      "Red Line",
      "Harbor Lights",
    ]);
  });
});

test("a YouTube-only song shows its thumbnail in the setlist row", async ({
  page,
  testApi,
}) => {
  await fillSetlist(testApi, seed.gigs.tentative.id, [SONGS.midnightTrain.id]);
  await openGig(page, seed.gigs.tentative);
  await expect(rows(page).first().locator("img")).toHaveAttribute(
    "src",
    /i\.ytimg\.com/,
  );
});

test("adding a new song in place appends it to the setlist", async ({
  page,
  isMobile,
}) => {
  await openGig(page, seed.gigs.tentative);
  await openLibrary(page);
  await page.getByRole("button", { name: "Add a new song" }).click();
  const sheet = page.getByRole("dialog", { name: "Add song" });
  await expect(sheet).toContainText("Add song");
  await sheet.getByRole("button", { name: "Enter manually" }).click();
  await sheet.getByLabel("Title").fill("Brand New Tune");
  await sheet.getByLabel("Artist").fill("Us");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect.poll(() => rowTitles(page)).toEqual(["Brand New Tune"]);
  // The phone library is a stacked drawer that need not stay open behind the sheet.
  if (isMobile) return;
  await expect(libraryRow(page, "Brand New Tune")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
});

test("a search with no matches offers Add this song with the text prefilled", async ({
  page,
}) => {
  await openGig(page, seed.gigs.tentative);
  await openLibrary(page);
  await page.getByLabel("Search the library").fill("Zebra Crossing");
  await expect(page.getByTestId("library-no-match")).toBeVisible();
  await page.getByRole("button", { name: "Add this song" }).click();
  const sheet = page.getByRole("dialog", { name: "Add song" });
  await expect(
    sheet.getByRole("textbox", { name: "Song link or search" }),
  ).toHaveValue("Zebra Crossing");
  await sheet.getByRole("button", { name: "Enter manually" }).click();
  await expect(sheet.getByLabel("Title")).toHaveValue("Zebra Crossing");
  await sheet.getByRole("button", { name: "Done" }).click();
  await expect(rows(page)).toHaveCount(1);
  await expect.poll(() => rowTitles(page)).toEqual(["Zebra Crossing"]);
});
