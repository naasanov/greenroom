import type { APIRequestContext, Page } from "@playwright/test";
import { SONGS, USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { BAND, FakeDrive, clientFor, setupDrive } from "./api-media-helpers.js";
import { cards, openLibrary, sheet } from "./library-helpers.js";

const SONG = SONGS.skyline;
const PHRASE = "Add this as a linked file instead?";
const fileUrl = (id: string) => `https://drive.google.com/file/d/${id}/view`;
const suggestion = (page: Page) =>
  sheet(page).getByTestId("drive-link-suggestion");

let ava: APIRequestContext;
let fake: FakeDrive;
let chartId: string;
let outsideId: string;

async function setReferences(refs: { label: string; value: string }[]) {
  const res = await ava.patch(`/bands/${BAND}/songs/${SONG.id}`, {
    data: { references: refs },
  });
  expect(res.status()).toBe(200);
}

const songFileNames = async () =>
  (
    (await (await ava.get(`/bands/${BAND}/songs/${SONG.id}/files`)).json()) as {
      name: string;
    }[]
  ).map((f) => f.name);

async function openSong(page: Page) {
  await openLibrary(page);
  await cards(page).filter({ hasText: SONG.title }).click();
  await expect(sheet(page).getByTestId("song-view")).toBeVisible();
}

async function editReferences(page: Page) {
  await openSong(page);
  await sheet(page).getByRole("button", { name: "Change references" }).click();
  await expect(sheet(page).getByTestId("references-edit")).toBeVisible();
}

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  ava = await clientFor(testApi, USERS.ava.email);
  fake = await FakeDrive.create();
  await setupDrive(ava);
  const root = (await fake.byName("Band stuff"))!;
  const other = (await fake.byName("Greenroom demo"))!;
  chartId = (
    await fake.external({
      action: "add",
      name: "Chart.pdf",
      parentId: root.id,
      mimeType: "application/pdf",
      content: "chart",
    })
  ).id;
  outsideId = (
    await fake.external({
      action: "add",
      name: "Elsewhere.pdf",
      parentId: other.id,
      mimeType: "application/pdf",
      content: "elsewhere",
    })
  ).id;
});

test("api: items report band membership, folders and existing song links", async () => {
  const folder = await fake.external({
    action: "folder",
    name: "Charts",
    parentId: (await fake.byName("Band stuff"))!.id,
  });
  const nested = await fake.external({
    action: "add",
    name: "Nested.pdf",
    parentId: folder.id,
    mimeType: "application/pdf",
    content: "n",
  });
  const get = (id: string) => ava.get(`/bands/${BAND}/files/items/${id}`);
  const file = await get(chartId);
  expect(file.status()).toBe(200);
  expect(await file.json()).toEqual({
    id: chartId,
    name: "Chart.pdf",
    isFolder: false,
    songLinks: [],
  });
  expect((await (await get(folder.id)).json()).isFolder).toBe(true);
  expect((await get(nested.id)).status()).toBe(200);
  for (const id of ["root", (await fake.byName("Band stuff"))!.id]) {
    expect((await get(id)).status(), id).toBe(404);
  }
  for (const id of [outsideId, "nope-nope-nope"]) {
    expect((await get(id)).status(), id).toBe(404);
  }
  await ava.put(`/bands/${BAND}/files/items/${chartId}/songs`, {
    data: { songIds: [SONGS.originalOne.id] },
  });
  expect((await (await get(chartId)).json()).songLinks).toEqual([
    { songId: SONGS.originalOne.id, title: "Original One" },
  ]);
});

test("an existing in-band reference offers Link file, which links once and drops the row", async ({
  page,
}) => {
  await ava.put(`/bands/${BAND}/files/items/${chartId}/songs`, {
    data: { songIds: [SONGS.originalOne.id] },
  });
  await setReferences([
    { label: "My chart", value: fileUrl(chartId) },
    { label: "Notes", value: "https://example.com/notes" },
  ]);
  let puts = 0;
  page.on("request", (r) => {
    if (r.method() === "PUT" && r.url().includes("/songs")) puts++;
  });
  await editReferences(page);
  const s = sheet(page);
  await expect(suggestion(page)).toHaveCount(1);
  await expect(suggestion(page)).toContainText(PHRASE);
  await expect(s.getByTestId("link-row")).toHaveCount(2);
  await suggestion(page).getByRole("button", { name: "Link file" }).dblclick();
  await expect(s.getByTestId("link-row")).toHaveCount(1);
  await expect(suggestion(page)).toHaveCount(0);
  await s.getByRole("button", { name: "Done" }).click();
  await expect(s.getByTestId("references-edit")).toHaveCount(0);
  // The row is gone, and the file shows under Files with its own name.
  await expect(s.getByTestId("reference-link")).toHaveCount(1);
  await expect(s.getByTestId("reference-link")).not.toContainText("My chart");
  await expect(s.getByTestId("song-file")).toHaveCount(1);
  await expect(s.getByTestId("song-file")).toHaveAttribute(
    "data-name",
    "Chart.pdf",
  );
  expect(puts).toBe(1);
  expect(await songFileNames()).toEqual(["Chart.pdf"]);
  // The file keeps its link to the other song.
  const item = await (
    await ava.get(`/bands/${BAND}/files/items/${chartId}`)
  ).json();
  expect(
    item.songLinks.map((l: { songId: string }) => l.songId).sort(),
  ).toEqual([SONG.id, SONGS.originalOne.id].sort());
});

test("greenroom Files and api content links to a band file offer Link file too", async ({
  page,
}) => {
  await setReferences([
    {
      label: "Chart in the app",
      value: `https://staging.greenroom.fyi/files?file=${chartId}`,
    },
    {
      label: "Chart download",
      value: `https://api.staging.greenroom.fyi/bands/${BAND}/files/items/${chartId}/content`,
    },
  ]);
  await editReferences(page);
  await expect(suggestion(page)).toHaveCount(2);
  await expect(suggestion(page).first()).toContainText(PHRASE);
});

test("Keep as reference hides the suggestion and the reference saves as typed", async ({
  page,
}) => {
  await setReferences([{ label: "My chart", value: fileUrl(chartId) }]);
  await editReferences(page);
  const s = sheet(page);
  await expect(suggestion(page)).toHaveCount(1);
  await suggestion(page)
    .getByRole("button", { name: "Keep as reference" })
    .click();
  await expect(suggestion(page)).toHaveCount(0);
  await s.getByLabel("Reference label").fill("Renamed chart");
  await s.getByRole("button", { name: "Done" }).click();
  await expect(s.getByTestId("references-edit")).toHaveCount(0);
  await expect(s.getByTestId("reference-link")).toHaveCount(1);
  await expect(s.getByTestId("reference-link")).toContainText("Renamed chart");
  expect(await songFileNames()).toEqual([]);
});

test("Keep as reference is remembered for that link when the editor is reopened", async ({
  page,
}) => {
  const otherId = (
    await fake.external({
      action: "add",
      name: "Other.pdf",
      parentId: (await fake.byName("Band stuff"))!.id,
      mimeType: "application/pdf",
      content: "other",
    })
  ).id;
  await setReferences([
    { label: "My chart", value: fileUrl(chartId) },
    { label: "Other", value: fileUrl(otherId) },
  ]);
  await editReferences(page);
  await expect(suggestion(page)).toHaveCount(2);
  await suggestion(page)
    .first()
    .getByRole("button", { name: "Keep as reference" })
    .click();
  await expect(suggestion(page)).toHaveCount(1);
  await page.reload();
  await editReferences(page);
  // Only the link that was not kept still offers the suggestion.
  await expect(suggestion(page)).toHaveCount(1);
});

test("Don't show again turns the suggestion off for every link and survives a reload", async ({
  page,
}) => {
  const otherId = (
    await fake.external({
      action: "add",
      name: "Other.pdf",
      parentId: (await fake.byName("Band stuff"))!.id,
      mimeType: "application/pdf",
      content: "other",
    })
  ).id;
  await setReferences([
    { label: "My chart", value: fileUrl(chartId) },
    { label: "Other", value: fileUrl(otherId) },
  ]);
  await editReferences(page);
  await expect(suggestion(page)).toHaveCount(2);
  await suggestion(page)
    .first()
    .getByRole("button", { name: "Don't show again" })
    .click();
  await expect(suggestion(page)).toHaveCount(0);
  await page.reload();
  await editReferences(page);
  await expect(sheet(page).getByTestId("link-row")).toHaveCount(2);
  await page.waitForLoadState("networkidle");
  await expect(suggestion(page)).toHaveCount(0);
});

test("the three suggestion buttons stay on one row at phone width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await setReferences([{ label: "My chart", value: fileUrl(chartId) }]);
  await editReferences(page);
  await expect(suggestion(page)).toHaveCount(1);
  const tops = await suggestion(page)
    .getByRole("button")
    .evaluateAll((els) =>
      els.map((e) => Math.round(e.getBoundingClientRect().top)),
    );
  expect(tops).toHaveLength(3);
  expect(new Set(tops).size).toBe(1);
  const box = await suggestion(page).boundingBox();
  const last = await suggestion(page)
    .getByRole("button", { name: "Don't show again" })
    .boundingBox();
  expect(last!.x + last!.width).toBeLessThanOrEqual(box!.x + box!.width);
});

test("typing a link suggests only for items inside the band Drive", async ({
  page,
}) => {
  await setReferences([]);
  await editReferences(page);
  const s = sheet(page);
  await s.getByRole("button", { name: "Add row" }).click();
  const value = s.getByLabel("Reference value");
  const checked = (id: string) =>
    page.waitForResponse(
      (r) =>
        r.url().includes(`/files/items/${id}`) &&
        r.request().method() === "GET",
    );
  for (const id of [outsideId, "unreadable-file-id-123"]) {
    const done = checked(id);
    await value.fill(fileUrl(id));
    expect((await done).status()).toBe(404);
    await expect(suggestion(page)).toHaveCount(0);
  }
  const done = checked(chartId);
  await value.fill(`https://docs.google.com/document/d/${chartId}/edit`);
  expect((await done).status()).toBe(200);
  await expect(suggestion(page)).toHaveCount(1);
  // Changing the value to something else withdraws the suggestion.
  await value.fill("https://example.com/plain");
  await expect(suggestion(page)).toHaveCount(0);
});

test("the full song form offers Link file too and saves without the row", async ({
  page,
}) => {
  await setReferences([{ label: "My chart", value: fileUrl(chartId) }]);
  await openSong(page);
  await sheet(page).getByRole("button", { name: "Edit", exact: true }).click();
  await expect(suggestion(page)).toHaveCount(1);
  await suggestion(page).getByRole("button", { name: "Link file" }).click();
  await expect(sheet(page).getByTestId("link-row")).toHaveCount(0);
  await sheet(page).getByRole("button", { name: "Save" }).click();
  await expect(sheet(page).getByTestId("song-file")).toHaveCount(1);
  await expect(sheet(page).getByTestId("reference-link")).toHaveCount(0);
  expect(await songFileNames()).toEqual(["Chart.pdf"]);
});
