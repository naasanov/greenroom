import { USERS } from "@greenroom/db";
import type { Page } from "@playwright/test";
import { expect, test } from "../src/fixtures.js";
import { FakeDrive, clientFor, setupDrive } from "./api-media-helpers.js";

// The Files view stays mounted while the folder changes; only what it shows changes.
test.use({ serviceWorkers: "block" });

const LONG = 30;

let fake: FakeDrive;
let rootId: string;

const tab = (page: Page) => page.getByTestId("files-tab");
const crumbs = (page: Page) => page.getByTestId("files-breadcrumbs");
const current = (page: Page) =>
  crumbs(page).locator('[aria-current="page"]:visible');
const row = (page: Page, name: string) =>
  page.locator(`[data-testid="file-row"][data-name="${name}"]:visible`);
const marked = (page: Page) =>
  tab(page)
    .filter({ visible: true })
    .evaluate((el) => (el as HTMLElement & { __kept?: boolean }).__kept);

async function mark(page: Page) {
  await tab(page)
    .filter({ visible: true })
    .evaluate((el) => {
      (el as HTMLElement & { __kept?: boolean }).__kept = true;
    });
}

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  const ava = await clientFor(testApi, USERS.ava.email);
  fake = await FakeDrive.create();
  rootId = (await setupDrive(ava)).folderId;
  const notes = await fake.external({
    action: "folder",
    name: "Rehearsal Notes",
    parentId: rootId,
  });
  await fake.external({
    action: "folder",
    name: "Old Takes",
    parentId: notes.id,
  });
  await fake.external({
    action: "add",
    name: "chart.txt",
    parentId: rootId,
    mimeType: "text/plain",
    content: "chart",
  });
});

test("moving between folders keeps the same view mounted", async ({ page }) => {
  await page.goto("/files");
  await expect(row(page, "chart.txt")).toBeVisible();
  await mark(page);

  await page.getByRole("link", { name: "Open Rehearsal Notes" }).click();
  await expect(current(page)).toHaveText("Rehearsal Notes");
  await page.getByRole("link", { name: "Open Old Takes" }).click();
  await expect(current(page)).toHaveText("Old Takes");
  await page.goBack();
  await expect(current(page)).toHaveText("Rehearsal Notes");
  await crumbs(page).getByRole("link", { name: "Files" }).click();
  await expect(row(page, "chart.txt")).toBeVisible();

  // One view node for the whole walk, not a hidden copy per folder.
  await expect(tab(page)).toHaveCount(1);
  await expect.poll(() => marked(page)).toBe(true);
});

test("changing folder clears the selection", async ({ page }) => {
  await page.goto("/files");
  await page.getByRole("link", { name: "Open Rehearsal Notes" }).click();
  await expect(current(page)).toHaveText("Rehearsal Notes");
  await page.getByRole("button", { name: "Select items" }).click();
  await page.getByRole("button", { name: "Select Old Takes" }).click();
  await expect(page.getByTestId("selection-count")).toHaveText("1");

  await crumbs(page).getByRole("link", { name: "Files" }).click();
  await expect(row(page, "chart.txt")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Select items" }),
  ).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("selection-count")).toHaveText("0");
  await expect(
    page.getByRole("button", { name: "Select chart.txt" }),
  ).toHaveCount(0);
});

const pad = (n: number) => String(n).padStart(2, "0");

// A root of many folders plus `zz-last`, which holds many files.
async function seedLong() {
  const last = await fake.external({
    action: "folder",
    name: `zz-last`,
    parentId: rootId,
  });
  await Promise.all(
    Array.from({ length: LONG }, (_, i) =>
      fake.external({
        action: "folder",
        name: `zz-${pad(i)}`,
        parentId: rootId,
      }),
    ),
  );
  await Promise.all(
    Array.from({ length: LONG }, (_, i) =>
      fake.external({
        action: "add",
        name: `take-${pad(i)}.txt`,
        parentId: last.id,
        mimeType: "text/plain",
        content: "take",
      }),
    ),
  );
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

test("opening a folder from a scrolled listing starts it at the top", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await seedLong();
  await page.goto("/files");
  const target = page.getByRole("link", { name: "Open zz-last" });
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  await expect.poll(() => scrollY(page)).toBeGreaterThan(0);
  await target.click();
  await expect(current(page)).toHaveText("zz-last");
  await expect(row(page, "take-00.txt")).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(0);
});

test("opening an already cached folder from a scrolled listing starts it at the top", async ({
  page,
}) => {
  test.setTimeout(60_000);
  await seedLong();
  await page.goto("/files");
  const target = page.getByRole("link", { name: "Open zz-last" });
  await target.click();
  await expect(row(page, "take-00.txt")).toBeVisible();
  await page.goBack();
  await expect(current(page)).toHaveText("Files");
  await expect(target).toBeVisible();
  await target.scrollIntoViewIfNeeded();
  await expect.poll(() => scrollY(page)).toBeGreaterThan(0);

  // The folder's listing is cached now, so it shows at once at the same height.
  await target.click();
  await expect(current(page)).toHaveText("zz-last");
  await expect(row(page, "take-00.txt")).toBeVisible();
  await expect.poll(() => scrollY(page)).toBe(0);
});

test("history back into a folder address that carries a Google document id does not open the viewer", async ({
  page,
}) => {
  const gdocs = await fake.external({
    action: "folder",
    name: "Gdocs",
    parentId: rootId,
  });
  await fake.external({
    action: "add",
    name: "Set notes",
    parentId: gdocs.id,
    mimeType: "application/vnd.google-apps.document",
    content: "doc",
  });
  // A blocked popup makes a tap show the document in the viewer, at `?file=`.
  await page.addInitScript(() => {
    window.open = () => null;
  });
  await page.goto("/files");
  await page.getByRole("link", { name: "Open Gdocs" }).click();
  await page.getByRole("button", { name: "Open Set notes" }).click();
  await expect(page.getByTestId("file-viewer")).toBeVisible();
  await expect(page).toHaveURL(/\?file=/);

  // Leave for the root through the router, so the entry with `?file=` stays in history.
  await page.evaluate(() =>
    (
      window as unknown as { next: { router: { push(u: string): void } } }
    ).next.router.push("/files"),
  );
  await expect(row(page, "chart.txt")).toBeVisible();
  await expect(page.getByTestId("file-viewer")).toBeHidden();

  await page.goBack();
  await expect(row(page, "Set notes")).toBeVisible();
  await expect(page.getByTestId("file-viewer")).toBeHidden();
});
