import { USERS } from "@greenroom/db";
import { request as pwRequest, type Page } from "@playwright/test";
import { API_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import type { ChangelogRepoData } from "../src/test-api.js";

// NEXT_PUBLIC_STAGING is inlined at web build time, so these specs need a
// staging web build (NEXT_PUBLIC_STAGING=1 pnpm build) and skip on the default one.
// The layout specs run on both projects; the older specs are desktop only.
test.skip(process.env.NEXT_PUBLIC_STAGING !== "1", "needs a staging web build");

const IN_STAGING = "factory:in-staging";

function repoData(
  prTitle = "Add setlist export",
  issue: { slug?: string; openPath?: string } = {},
): ChangelogRepoData {
  const commit = (sha: string, summary: string, at: string) => ({
    sha,
    summary,
    authoredAt: at,
    parentCount: 1,
  });
  return {
    prs: [
      {
        number: 7,
        title: prTitle,
        url: "https://github.test/pull/7",
        headSha: "aaaaaaa",
        isCrossRepository: false,
        stagingState: "success",
        issues: [
          {
            number: 70,
            title: "Export setlists",
            url: "https://github.test/issues/70",
            labels: [IN_STAGING, ...(issue.slug ? [`slug:${issue.slug}`] : [])],
            openPath: issue.openPath ?? null,
          },
        ],
        commits: [
          commit("c1", "Wire up export button", "2026-01-02T00:00:00Z"),
          commit("c2", "Add export endpoint", "2026-01-01T00:00:00Z"),
        ],
      },
    ],
  };
}

async function setup(
  loginAs: (email: string) => Promise<{ user: { id: string } }>,
  testApi: {
    seed(s: string): Promise<unknown>;
    setChangelog(d: ChangelogRepoData): Promise<void>;
  },
) {
  await testApi.seed("band");
  const { user } = await loginAs(USERS.ava.email);
  const control = await pwRequest.newContext({ baseURL: API_URL });
  await control.post("/__test__/github-tickets/owners", {
    data: { ids: [user.id] },
  });
  await control.post("/__test__/github-tickets/issues", {
    data: { number: 70, labels: [IN_STAGING] },
  });
  await testApi.setChangelog(repoData());
  return control;
}

// The changelog polls every 60s; the page clock is installed before goto.
const refetch = (page: Page) => page.clock.fastForward(61_000);

test("feedback control sits beside the ticket name and survives collapsing", async ({
  page,
  loginAs,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "desktop only");
  const control = await setup(loginAs, testApi);
  await page.clock.install();
  await page.goto("/events");
  await page.getByTestId("staging-changelog-button").click();
  const group = page.getByTestId("staging-group");
  const title = group.getByRole("link", { name: "Add setlist export" });
  const feedback = group.getByTestId("staging-send-feedback");
  await expect(feedback).toBeVisible();
  const [t, f, commits] = await Promise.all([
    title.boundingBox(),
    feedback.boundingBox(),
    group.getByTestId("staging-group-commits").boundingBox(),
  ]);
  // Beside the title (not below the commit list) and above the commits.
  expect(f!.y).toBeLessThan(commits!.y);
  expect(Math.abs(f!.y - t!.y)).toBeLessThan(40);

  const toggle = group.getByRole("button", {
    name: "Commits for Add setlist export",
  });
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  await expect(group.getByText("Wire up export button")).toBeVisible();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(group.getByText("Wire up export button")).toBeHidden();
  await expect(feedback).toBeVisible();

  // A refetch with changed data keeps the group collapsed.
  await testApi.setChangelog(repoData("Add setlist export v2"));
  await refetch(page);
  await expect(
    group.getByRole("link", { name: "Add setlist export v2" }),
  ).toBeVisible();
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(group.getByText("Wire up export button")).toBeHidden();
  await toggle.click();
  await expect(group.getByText("Wire up export button")).toBeVisible();
  await control.dispose();
});

test("ticket feedback sends without a category; general feedback still needs one", async ({
  page,
  loginAs,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "desktop only");
  const control = await setup(loginAs, testApi);
  await page.clock.install();
  await page.goto("/events");
  await page.getByTestId("staging-changelog-button").click();
  await page.getByRole("button", { name: "Send feedback on this" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await expect(sheet.getByTestId("feedback-ticket")).toBeVisible();
  const send = sheet.getByRole("button", { name: "Send", exact: true });
  await sheet.getByLabel("Message").fill("Looks good on staging");
  await expect(send).toBeEnabled();
  await send.click();
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  const comments = (await (
    await control.get("/__test__/github-tickets/comments")
  ).json()) as { issue: number; body: string }[];
  expect(comments).toHaveLength(1);
  expect(comments[0]!.issue).toBe(70);
  expect(comments[0]!.body).toContain("Looks good on staging");
  await sheet.getByRole("button", { name: "Done" }).click();

  // Without a ticket the category is required again.
  await page
    .getByRole("button", { name: "Send feedback", exact: true })
    .click();
  await expect(sheet.getByTestId("feedback-ticket")).toHaveCount(0);
  await sheet.getByLabel("Message").fill("General note");
  await expect(send).toBeDisabled();
  await sheet.getByLabel("Category").selectOption({ label: "Bug" });
  await expect(send).toBeEnabled();
  await control.dispose();
});

for (const scheme of ["light", "dark"] as const) {
  test(`new-version toast stays dark with readable controls in ${scheme} mode`, async ({
    page,
    loginAs,
    testApi,
    isMobile,
  }) => {
    test.skip(isMobile, "desktop only");
    const control = await setup(loginAs, testApi);
    await page.emulateMedia({ colorScheme: scheme });
    await page.clock.install();
    await page.goto("/events");
    await expect(page.getByTestId("staging-changelog-button")).toBeVisible();
    const data = repoData();
    data.prs![0]!.headSha = "bbbbbbb";
    await testApi.setChangelog(data);
    await refetch(page);
    const toast = page.getByTestId("staging-toast");
    await expect(toast).toBeVisible();

    // Resolve computed colors to rgb through a canvas so oklch values compare.
    const lum = (el: string, prop: "backgroundColor" | "color") =>
      page.evaluate(
        ([testId, p]) => {
          const root = document.querySelector(`[data-testid="staging-toast"]`)!;
          const node =
            testId === "toast"
              ? root
              : testId === "refresh"
                ? [...root.querySelectorAll("button")].find(
                    (b) => b.textContent === "Refresh",
                  )!
                : root.querySelector('button[aria-label="Dismiss"]')!;
          const css = getComputedStyle(node)[p as "color"];
          const c = document.createElement("canvas").getContext("2d")!;
          c.fillStyle = css;
          c.fillRect(0, 0, 1, 1);
          const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
          const ch = (v: number) => {
            const s = v / 255;
            return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          };
          return 0.2126 * ch(r!) + 0.7152 * ch(g!) + 0.0722 * ch(b!);
        },
        [el, prop] as const,
      );
    const ratio = (a: number, b: number) =>
      (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

    const surface = await lum("toast", "backgroundColor");
    expect(surface).toBeLessThan(0.05);
    expect(ratio(surface, await lum("toast", "color"))).toBeGreaterThan(7);
    const refreshBg = await lum("refresh", "backgroundColor");
    expect(ratio(refreshBg, await lum("refresh", "color"))).toBeGreaterThan(7);
    expect(ratio(refreshBg, surface)).toBeGreaterThan(3);
    expect(ratio(surface, await lum("dismiss", "color"))).toBeGreaterThan(4.5);
    await control.dispose();
  });
}

async function openPanel(page: Page) {
  await page.clock.install();
  await page.goto("/events");
  await page.getByTestId("staging-changelog-button").click();
  const group = page.getByTestId("staging-group");
  await expect(group).toBeVisible();
  return group;
}

test("a group shows one title with the issue reference folded in", async ({
  page,
  loginAs,
  testApi,
}) => {
  const control = await setup(loginAs, testApi);
  const group = await openPanel(page);
  await expect(group.getByRole("heading")).toHaveCount(1);
  await expect(
    group.getByRole("link", { name: "Add setlist export" }),
  ).toHaveCount(1);
  const ref = group.getByTestId("staging-issue-ref");
  await expect(ref).toHaveText("#70");
  await expect(ref).toHaveAttribute("href", "https://github.test/issues/70");
  // The linked issue title is not printed a second time.
  await expect(group).not.toContainText("Export setlists");
  await control.dispose();
});

test("the ticket slug shows in a monospace tag only when the issue has one", async ({
  page,
  loginAs,
  testApi,
}) => {
  const control = await setup(loginAs, testApi);
  await testApi.setChangelog(
    repoData("Add setlist export", { slug: "greenroom.export-setlists" }),
  );
  const group = await openPanel(page);
  const tag = group.getByTestId("staging-group-slug");
  await expect(tag).toHaveText("greenroom.export-setlists");
  await expect
    .poll(() => tag.evaluate((el) => getComputedStyle(el).fontFamily))
    .toMatch(/mono/i);

  await testApi.setChangelog(repoData());
  await refetch(page);
  await expect(group.getByTestId("staging-group-slug")).toHaveCount(0);
  await expect(group.getByTestId("staging-issue-ref")).toHaveText("#70");
  await control.dispose();
});

test("feedback and open actions are icon buttons that keep ids and names", async ({
  page,
  loginAs,
  testApi,
}) => {
  const control = await setup(loginAs, testApi);
  await testApi.setChangelog(
    repoData("Add setlist export", { openPath: "/events" }),
  );
  const group = await openPanel(page);
  const feedback = group.getByRole("button", { name: "Send feedback on this" });
  const open = group.getByRole("link", { name: "Open", exact: true });
  await expect(feedback).toHaveAttribute(
    "data-testid",
    "staging-send-feedback",
  );
  await expect(open).toHaveAttribute("data-testid", "staging-open-link");
  for (const action of [feedback, open]) {
    await expect(action).toHaveAttribute("title", /./);
    await expect(action.locator("svg")).toHaveCount(1);
    await expect(action).toHaveText("");
    await expect
      .poll(async () => {
        const box = await action.boundingBox();
        return box ? Math.min(box.width, box.height) : 0;
      })
      .toBeGreaterThanOrEqual(40);
  }
  await control.dispose();
});

for (const width of [390, null] as const) {
  test(`title keeps its width and the left edges line up (${width ?? "native"})`, async ({
    page,
    loginAs,
    testApi,
    isMobile,
  }) => {
    test.skip(width === null && isMobile, "native width is the 390 run");
    if (width) await page.setViewportSize({ width, height: 844 });
    const control = await setup(loginAs, testApi);
    const longTitle =
      "Bulk download and move between folders for the whole files tab";
    await testApi.setChangelog(
      repoData(longTitle, {
        slug: "greenroom.files-bulk-actions",
        openPath: "/events",
      }),
    );
    const group = await openPanel(page);
    const heading = group.getByRole("heading");
    const actions = group.getByTestId("staging-group-actions");
    const body = page
      .getByTestId("staging-changelog-sheet")
      .getByTestId("right-sheet-body");
    await expect(heading).toContainText(longTitle);
    await expect
      .poll(async () => {
        const [h, a, b] = await Promise.all([
          heading.boundingBox(),
          actions.boundingBox(),
          body.boundingBox(),
        ]);
        if (!h || !a || !b) return false;
        // The body has 20px of padding on each side.
        const wideEnough = h.width >= (b.width - 40) * 0.5;
        return wideEnough && h.x + h.width <= a.x + 1;
      })
      .toBe(true);

    const row = group
      .getByTestId("staging-group-commits")
      .locator("li")
      .first();
    await expect(row).toBeVisible();
    await expect
      .poll(async () => {
        const [h, r] = await Promise.all([
          heading.boundingBox(),
          row.boundingBox(),
        ]);
        return Math.abs(h!.x - r!.x);
      })
      .toBeLessThanOrEqual(1);
    await control.dispose();
  });
}

test("new-version toast closes from its Dismiss button", async ({
  page,
  loginAs,
  testApi,
}) => {
  const control = await setup(loginAs, testApi);
  await page.clock.install();
  await page.goto("/events");
  await expect(page.getByTestId("staging-changelog-button")).toBeVisible();
  const data = repoData();
  data.prs![0]!.headSha = "bbbbbbb";
  await testApi.setChangelog(data);
  await refetch(page);
  const toast = page.getByTestId("staging-toast");
  await expect(toast).toBeVisible();
  await toast.getByRole("button", { name: "Dismiss" }).click();
  await expect(toast).toHaveCount(0);
  await control.dispose();
});
