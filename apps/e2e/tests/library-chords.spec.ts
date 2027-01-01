import type { Page } from "@playwright/test";
import { USERS } from "@greenroom/db";
import type { BandSeedResult } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import {
  apiAs,
  cards,
  chooseSort,
  fabAction,
  openLibrary,
  sheet,
} from "./library-helpers.js";

const FAKE = "https://tabs.ultimate-guitar.com/tab/fake";
const AVA = USERS.ava.email;
let seed: BandSeedResult;

test.setTimeout(60_000);

test.beforeEach(async ({ testApi, loginAs }) => {
  seed = await testApi.seed("band");
  await loginAs(AVA);
});

async function arrange(testApi: TestApi) {
  const api = await apiAs(testApi, AVA);
  const bandId = seed.bands.nightOwls.id;
  const song = async (
    title: string,
    references: { label: string; value: string }[] = [],
    durationSeconds?: number,
  ) => {
    const res = await api.post(`/bands/${bandId}/songs`, {
      data: { title, references, durationSeconds },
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
  return { api, bandId, song, importChords };
}

const rejected = (page: Page, songId: string) =>
  page.evaluate(
    (id) => localStorage.getItem(`chords-import-rejected:${id}`),
    songId,
  );

async function openSong(page: Page, title: string) {
  await openLibrary(page);
  await cards(page).filter({ hasText: title }).click();
  await expect(sheet(page).getByTestId("song-view")).toBeVisible();
}

test("Ultimate Guitar chip adds a reference, saving auto-imports the sheet, reader transposes", async ({
  page,
}) => {
  await openLibrary(page);
  await fabAction(page, "add-song");
  await sheet(page)
    .getByRole("textbox", { name: "Song link or search" })
    .fill("Wonderwall");
  await sheet(page).getByRole("button", { name: "Enter manually" }).click();
  await expect(sheet(page).getByLabel("Title")).toHaveValue("Wonderwall");

  const chip = sheet(page).getByTestId("reference-chip-ultimate-guitar");
  await expect(chip).toBeVisible();
  await expect(
    sheet(page).getByTestId("reference-chip-ultimate-guitar-others"),
  ).toHaveCount(0);
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(
    sheet(page)
      .getByTestId("link-row")
      .last()
      .getByRole("combobox", { name: "Reference label" }),
  ).toHaveValue("Ultimate Guitar");
  await expect(
    sheet(page)
      .getByTestId("link-row")
      .last()
      .getByRole("textbox", { name: "Reference value" }),
  ).toHaveValue(`${FAKE}/wonderwall-chords-3`);
  await sheet(page).getByRole("button", { name: "Done" }).click();

  await expect(sheet(page).getByTestId("song-chords-button")).toBeVisible();
  const songId = new URL(page.url()).pathname.split("/").pop();
  expect(songId).toBeTruthy();

  await page.goto(`/songs/${songId}/chords`);
  await expect(page.getByTestId("chords-reader")).toBeVisible();
  const lines = page.getByTestId("chords-line");
  await expect(lines.first()).toBeVisible();
  const chordNames = () =>
    lines
      .locator("[data-chord]")
      .evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-chord")).join("|"),
      );
  const before = await chordNames();
  await page.getByTestId("chords-key-button").click();
  await page.getByTestId("chords-transpose-up").click();
  await expect.poll(chordNames).not.toBe(before);
});

test("Ultimate Guitar chip in view mode saves the reference right away", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  await song("Wonderwall");
  await openSong(page, "Wonderwall");
  const chip = sheet(page).getByTestId("reference-chip-ultimate-guitar");
  await chip.click();
  await expect(chip).toHaveCount(0);
  await expect(sheet(page).getByTestId("references-edit")).toHaveCount(0);
  await expect(sheet(page).getByTestId("reference-link")).toHaveCount(1);
  await expect(sheet(page).getByTestId("song-chords-button")).toBeVisible();
});

test("Ultimate Guitar chip orders among suggestion chips by band usage", async ({
  page,
  testApi,
}) => {
  const source = "https://youtu.be/chordsorder1";
  await testApi.seedMusicLink(source, {
    spotify: "https://open.spotify.com/track/chordsorder",
    youtube: "https://www.youtube.com/watch?v=chordsorder",
  });
  const { song } = await arrange(testApi);
  // Ultimate Guitar is the band's most used label, then YouTube; Spotify is unused.
  for (const title of ["Used A", "Used B", "Used C"]) {
    await song(title, [{ label: "Ultimate Guitar", value: `${FAKE}/x` }]);
  }
  await song("Used D", [{ label: "YouTube", value: "https://youtu.be/d" }]);
  await song("Wonderwall", [{ label: "Chart", value: source }]);
  await openSong(page, "Wonderwall");
  await sheet(page).getByRole("button", { name: "Edit" }).click();
  // Chips can sit behind the dots chip on a narrow row; reveal them when they do.
  const more = sheet(page).getByTestId("suggestion-chips-more");
  await expect(
    more.or(sheet(page).getByTestId("suggestion-chip").first()),
  ).toBeVisible();
  if (
    (await more.count()) > 0 &&
    (await more.getAttribute("aria-expanded")) === "false"
  ) {
    await more.click();
  }
  await expect(
    sheet(page).locator(
      '[data-testid="suggestion-chip"], [data-testid="reference-chip-ultimate-guitar"]',
    ),
  ).toHaveText(["Ultimate Guitar", "YouTube", "Spotify"]);
});

test("a song with a findable Ultimate Guitar link gets chords without a reference", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  await song("Wonderwall");
  await openSong(page, "Wonderwall");
  await expect(sheet(page).getByTestId("song-chords-button")).toBeVisible();
  await expect(sheet(page).getByTestId("reference-link")).toHaveCount(0);
  await expect(sheet(page).getByTestId("song-chords-add")).toHaveCount(0);
  await sheet(page).getByTestId("song-chords-menu").click();
  await expect(page.getByTestId("song-chords-refresh")).toBeVisible();
  await expect(page.getByTestId("song-chords-edit")).toBeVisible();
  await expect(page.getByTestId("song-chords-versions")).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /remove/i })).toHaveCount(0);
});

test("a stored chords-auto-import guard does not block the import", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  const id = await song("Wonderwall");
  await page.addInitScript((songId) => {
    localStorage.setItem(`chords-auto-import:${songId}`, "1");
  }, id);
  await openSong(page, "Wonderwall");
  await expect(sheet(page).getByTestId("song-chords-button")).toBeVisible();
});

test("a transient import failure is tried once per open and not remembered", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  const url = `${FAKE}/broken-1`;
  const id = await song("Broken Song", [{ label: "Tab", value: url }]);
  await openSong(page, "Broken Song");
  const error = sheet(page).getByTestId("song-chords-error");
  await expect(error).toBeVisible();
  // A loop would add fetches while the page sits on the error.
  await page.waitForTimeout(2_000);
  expect((await testApi.ugCalls()).fetches).toEqual([url]);
  await expect.poll(() => rejected(page, id)).toBeNull();

  await page.reload();
  await expect(error).toBeVisible({ timeout: 15_000 });
  await expect
    .poll(async () => (await testApi.ugCalls()).fetches)
    .toEqual([url, url]);
});

test("a rejected link is not imported automatically again", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  const url = `${FAKE}/x-official-1`;
  const id = await song("Official Song", [{ label: "Tab", value: url }]);
  await openSong(page, "Official Song");
  await expect(sheet(page).getByTestId("song-chords-error")).toBeVisible();
  await expect.poll(() => rejected(page, id)).toBe("1");

  await page.reload();
  await expect(sheet(page).getByTestId("song-chords-empty")).toBeVisible({
    timeout: 15_000,
  });
  await page.waitForTimeout(2_000);
  expect((await testApi.ugCalls()).fetches).toEqual([url]);
});

test("Write my own creates a sheet on the fullscreen editor", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  const id = await song("My Original");
  await openSong(page, "My Original");
  await sheet(page).getByTestId("song-chords-add").click();
  await sheet(page).getByTestId("song-chords-write").click();
  await expect(page).toHaveURL(new RegExp(`/songs/${id}/chords/edit`));
  const editor = page.getByTestId("chords-editor");
  await expect(editor).toBeVisible();
  await editor
    .getByTestId("chords-editor-text")
    .fill("[Verse]\nAm    F\nHello darkness my old friend\n");
  await expect(editor.getByTestId("chords-editor-preview")).toContainText(
    "friend",
  );
  await editor.getByTestId("chords-editor-save").click();
  await expect(sheet(page).getByTestId("song-chords-button")).toBeVisible();
  await sheet(page).getByTestId("song-chords-menu").click();
  await expect(page.getByTestId("song-chords-edit")).toBeVisible();
  await expect(page.getByTestId("song-chords-refresh")).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.goto(`/songs/${id}/chords`);
  await expect(page.getByTestId("chords-reader")).toContainText("friend");
});

test("a broken link shows the error and Retry", async ({ page, testApi }) => {
  const { song } = await arrange(testApi);
  await song("Broken Song", [{ label: "Tab", value: `${FAKE}/broken-1` }]);
  await openSong(page, "Broken Song");
  const error = sheet(page).getByTestId("song-chords-error");
  await expect(error).toContainText("Couldn't import chords from this link");
  await sheet(page).getByTestId("song-chords-retry").click();
  await expect(error).toContainText("Couldn't import chords from this link");
  await expect(sheet(page).getByTestId("song-chords-button")).toHaveCount(0);
});

test("an Official tab explains it cannot be imported", async ({
  page,
  testApi,
}) => {
  const { song } = await arrange(testApi);
  await song("Official Song", [
    { label: "Tab", value: `${FAKE}/x-official-1` },
  ]);
  await openSong(page, "Official Song");
  await expect(sheet(page).getByTestId("song-chords-error")).toContainText(
    "Official/Pro tab",
  );
});

// Title order keeps the two test songs adjacent, so phones can move between
// them with the sheet arrows. Wider screens switch by card.
async function openByTitle(page: Page, title: string) {
  await openLibrary(page);
  await chooseSort(page, "Title A-Z");
  await cards(page).filter({ hasText: title }).click();
  await expect(sheet(page).getByTestId("song-chords-add")).toBeVisible();
}

async function switchTo(
  page: Page,
  isMobile: boolean,
  title: string,
  arrow: "Previous" | "Next",
) {
  if (isMobile) await sheet(page).getByRole("button", { name: arrow }).click();
  else await cards(page).filter({ hasText: title }).click();
  await expect(sheet(page).getByTestId("song-title")).toHaveText(title);
}

test("a failed import and its paste box stay with their song", async ({
  page,
  testApi,
  isMobile,
}) => {
  const { song } = await arrange(testApi);
  await song("Zulu Broken", [{ label: "Tab", value: `${FAKE}/broken-1` }]);
  await song("Zulu Plain");
  await openByTitle(page, "Zulu Plain");

  await switchTo(page, isMobile, "Zulu Broken", "Previous");
  await expect(sheet(page).getByTestId("song-chords-error")).toBeVisible();
  await sheet(page).getByTestId("song-chords-add").click();
  await sheet(page).getByTestId("song-chords-paste").fill("half a link");

  await switchTo(page, isMobile, "Zulu Plain", "Next");
  await expect(sheet(page).getByTestId("song-chords-add")).toBeVisible();
  await expect(sheet(page).getByTestId("song-chords-error")).toHaveCount(0);
  await expect(sheet(page).getByTestId("song-chords-paste")).toHaveCount(0);
});

test("an automatic import from a stale index keeps a bandmate's sheet", async ({
  page,
  testApi,
  isMobile,
}) => {
  const { api, bandId, song } = await arrange(testApi);
  const id = await song("Zulu Tab", [
    { label: "Tab", value: `${FAKE}/wonderwall-chords-3` },
  ]);
  await song("Zulu Zed");
  // The index loads here, before the sheet exists.
  await openByTitle(page, "Zulu Zed");
  const url = `/bands/${bandId}/chords/songs/${id}`;
  const put = await api.put(url, { data: { text: "Am\nmy own words" } });
  expect(put.ok()).toBe(true);

  const imported = page.waitForResponse(
    (r) => r.url().endsWith(`${url}/import`) && r.request().method() === "POST",
  );
  await switchTo(page, isMobile, "Zulu Tab", "Previous");
  expect(await (await imported).json()).toMatchObject({ source: "manual" });
  await expect(sheet(page).getByTestId("song-chords-button")).toBeVisible();
  expect(await (await api.get(url)).json()).toMatchObject({
    source: "manual",
  });
  expect((await testApi.ugCalls()).fetches).toEqual([]);
});

test("setlist rows show a chords icon only for songs with a sheet", async ({
  page,
  testApi,
}) => {
  const { api, bandId, song, importChords } = await arrange(testApi);
  const withSheet = await song("Wonderwall", [], 258);
  const without = await song("Plain Song", [], 185);
  await importChords(withSheet, `${FAKE}/wonderwall-chords-3`);
  const sl = await (
    await api.get(`/bands/${bandId}/gigs/${seed.gigs.tentative.id}/setlist`)
  ).json();
  const put = await api.put(`/bands/${bandId}/setlists/${sl.id}/items`, {
    data: { songIds: [withSheet, without] },
  });
  expect(put.ok()).toBe(true);

  await page.goto(`/gigs/${seed.gigs.tentative.id}`);
  await expect(page.getByTestId("setlist-section")).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByTestId("setlist-row")).toHaveCount(2);
  const icon = page.getByTestId("song-row-chords");
  await expect(icon).toHaveCount(1);
  await expect(icon).toHaveAttribute(
    "aria-label",
    "Open chords for Wonderwall",
  );
  // Durations share a right edge whether or not the row has a chords link.
  const right = async (title: string, time: string) => {
    const box = await page
      .getByTestId("setlist-row")
      .filter({ hasText: title })
      .getByText(time, { exact: true })
      .boundingBox();
    return box!.x + box!.width;
  };
  expect(await right("Wonderwall", "4:18")).toBeCloseTo(
    await right("Plain Song", "3:05"),
    0,
  );
  await icon.click();
  await expect(page).toHaveURL(new RegExp(`/songs/${withSheet}/chords`));
  await expect(page.getByTestId("chords-reader")).toBeVisible();
});
