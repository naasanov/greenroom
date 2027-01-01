import type { Page } from "@playwright/test";
import { USERS } from "@greenroom/db";
import type { BandSeedResult } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import { apiAs, cards, openLibrary, sheet } from "./library-helpers.js";

const FAKE = "https://tabs.ultimate-guitar.com/tab/fake";
const BEST = `${FAKE}/wonderwall-chords-3`;
const OTHER = `${FAKE}/wonderwall-chords-2`;
const AVA = USERS.ava.email;
let seed: BandSeedResult;

test.setTimeout(90_000);

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(AVA);
});

async function arrange(testApi: TestApi) {
  const api = await apiAs(testApi, AVA);
  const bandId = seed.bands.nightOwls.id;
  const song = async (title: string) => {
    const res = await api.post(`/bands/${bandId}/songs`, {
      data: { title, references: [] },
    });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()).id as string;
  };
  const importChords = async (songId: string, url: string) => {
    const res = await api.post(
      `/bands/${bandId}/chords/songs/${songId}/import`,
      { data: { url } },
    );
    expect(res.ok(), await res.text()).toBe(true);
  };
  const saved = async (songId: string) => {
    const res = await api.get(`/bands/${bandId}/chords/songs/${songId}`);
    expect(res.ok(), await res.text()).toBe(true);
    return (await res.json()) as {
      sourceUrl: string | null;
      editedAt: string | null;
    };
  };
  return { api, bandId, song, importChords, saved };
}

async function openSong(page: Page, title: string) {
  await openLibrary(page);
  await cards(page).filter({ hasText: title }).click();
  await expect(sheet(page).getByTestId("song-view")).toBeVisible();
}

async function pickVersion(page: Page, ratings: string) {
  await sheet(page).getByTestId("song-chords-menu").click();
  await page.getByTestId("song-chords-versions").click();
  await page
    .getByTestId("song-chords-version")
    .filter({ hasText: ratings })
    .click();
}

test("chords open fullscreen from the song sheet and never in a sidebar", async ({
  page,
  testApi,
}) => {
  const { song, importChords } = await arrange(testApi);
  const id = await song("Wonderwall");
  await importChords(id, BEST);
  await openSong(page, "Wonderwall");
  const button = sheet(page).getByTestId("song-chords-button");
  await expect(button).toBeVisible();
  await expect(page.getByTestId("song-chords-panel")).toHaveCount(0);
  await button.click();
  await expect(page).toHaveURL(new RegExp(`/songs/${id}/chords$`));
  await expect(page.getByTestId("chords-reader")).toBeVisible();
  await expect(page.getByTestId("song-chords-panel")).toHaveCount(0);
  await expect(page.getByTestId("chords-fullscreen")).toHaveCount(0);
  const box = await page.getByTestId("chords-reader").boundingBox();
  const viewport = page.viewportSize()!;
  expect(box!.width).toBe(viewport.width);
  expect(box!.height).toBe(viewport.height);
});

test("a setlist row opens the chords fullscreen", async ({ page, testApi }) => {
  const { api, bandId, song, importChords } = await arrange(testApi);
  const id = await song("Wonderwall");
  await importChords(id, BEST);
  const sl = await (
    await api.get(`/bands/${bandId}/gigs/${seed.gigs.tentative.id}/setlist`)
  ).json();
  const put = await api.put(`/bands/${bandId}/setlists/${sl.id}/items`, {
    data: { songIds: [id] },
  });
  expect(put.ok()).toBe(true);
  await page.goto(`/gigs/${seed.gigs.tentative.id}`);
  await expect(page.getByTestId("setlist-row")).toHaveCount(1, {
    timeout: 15_000,
  });
  await page.getByTestId("song-row-chords").click();
  await expect(page).toHaveURL(new RegExp(`/songs/${id}/chords$`));
  await expect(page.getByTestId("chords-reader")).toBeVisible();
  await expect(page.getByTestId("song-chords-panel")).toHaveCount(0);
});

test("the edit view shows the editor beside the preview on a wide screen", async ({
  page,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "needs the wide layout");
  const { song, importChords } = await arrange(testApi);
  const id = await song("Wonderwall");
  await importChords(id, BEST);
  await openSong(page, "Wonderwall");
  await sheet(page).getByTestId("song-chords-menu").click();
  await page.getByTestId("song-chords-edit").click();
  await expect(page).toHaveURL(new RegExp(`/songs/${id}/chords/edit$`));
  const text = page.getByTestId("chords-editor-text");
  const preview = page.getByTestId("chords-editor-preview");
  await expect(text).toBeVisible();
  await expect(preview).toContainText("Today is gonna be the day");
  const t = (await text.boundingBox())!;
  const p = (await preview.boundingBox())!;
  expect(p.x).toBeGreaterThanOrEqual(t.x + t.width);
  expect(Math.abs(p.y - t.y)).toBeLessThan(120);
});

test("the edit view stacks the editor above the preview on a narrow screen", async ({
  page,
  testApi,
}) => {
  const { song, importChords } = await arrange(testApi);
  const id = await song("Wonderwall");
  await importChords(id, BEST);
  await page.setViewportSize({ width: 390, height: 800 });
  await page.goto(`/songs/${id}/chords/edit`);
  const text = page.getByTestId("chords-editor-text");
  const preview = page.getByTestId("chords-editor-preview");
  await expect(preview).toContainText("Today is gonna be the day");
  const t = (await text.boundingBox())!;
  const p = (await preview.boundingBox())!;
  expect(p.y).toBeGreaterThanOrEqual(t.y + t.height);
});

test("the editor tints headers and chords, aligned with its text", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  const id = await song("Wonderwall");
  await page.goto(`/songs/${id}/chords/edit`);
  const text = page.getByTestId("chords-editor-text");
  const layer = page.getByTestId("chords-editor-highlight");
  const lyric = "a very long lyric line that cannot fit ".repeat(8);
  const value = `[Verse]\nAm    F  N.C.\n${lyric}\nAm I a lyric\n${"\n".repeat(30)}Chorus:\n`;
  await text.fill(value);

  await expect(layer.locator('[data-highlight="section"]')).toHaveText([
    "[Verse]",
    "Chorus:",
  ]);
  await expect(layer.locator('[data-highlight="chord"]')).toHaveText([
    "Am",
    "F",
  ]);
  await expect.poll(() => layer.textContent()).toBe(`${value} `);
  const box = await text.boundingBox();
  await expect.poll(() => layer.boundingBox()).toEqual(box);
  // The textarea never scrolls itself, so the two layers cannot drift apart.
  await expect
    .poll(() =>
      text.evaluate((el) => [
        el.scrollWidth - el.clientWidth,
        el.scrollHeight - el.clientHeight,
      ]),
    )
    .toEqual([0, 0]);
});

test("the version picker lives in the chords menu, not on the reference chip", async ({
  page,
  testApi,
}) => {
  const { song, importChords, saved } = await arrange(testApi);
  const id = await song("Wonderwall");
  await importChords(id, BEST);
  await openSong(page, "Wonderwall");
  await pickVersion(page, "4.6, 2500 ratings");
  await expect.poll(async () => (await saved(id)).sourceUrl).toBe(OTHER);
  await expect(page.getByRole("alertdialog")).toHaveCount(0);

  await sheet(page).getByRole("button", { name: "Edit" }).click();
  await expect(
    sheet(page).getByTestId("reference-chip-ultimate-guitar-others"),
  ).toHaveCount(0);
});

test("switching version over custom chords asks first, cancel keeps them", async ({
  page,
  testApi,
}) => {
  const { api, bandId, song, importChords, saved } = await arrange(testApi);
  const id = await song("Wonderwall");
  await importChords(id, BEST);
  const edit = await api.put(`/bands/${bandId}/chords/songs/${id}`, {
    data: { text: "[Verse]\nAm    F\nMy own words" },
  });
  expect(edit.ok()).toBe(true);
  await openSong(page, "Wonderwall");

  await pickVersion(page, "4.6, 2500 ratings");
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText("Replace custom chords?");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await expect
    .poll(async () => {
      const kept = await saved(id);
      return [kept.sourceUrl, kept.editedAt !== null];
    })
    .toEqual([BEST, true]);
});

test("switching version over custom chords replaces them once confirmed", async ({
  page,
  testApi,
}) => {
  const { api, bandId, song, importChords, saved } = await arrange(testApi);
  const id = await song("Wonderwall");
  await importChords(id, BEST);
  const edit = await api.put(`/bands/${bandId}/chords/songs/${id}`, {
    data: { text: "[Verse]\nAm    F\nMy own words" },
  });
  expect(edit.ok()).toBe(true);
  await openSong(page, "Wonderwall");

  await pickVersion(page, "4.6, 2500 ratings");
  const dialog = page.getByRole("alertdialog");
  await dialog.getByRole("button", { name: "Replace" }).click();
  await expect.poll(async () => (await saved(id)).sourceUrl).toBe(OTHER);
  expect((await saved(id)).editedAt).toBeNull();
});
