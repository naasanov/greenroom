import { USERS } from "@greenroom/db";
import { request as pwRequest, type Page } from "@playwright/test";
import { API_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import type { ChangelogRepoData } from "../src/test-api.js";

// Needs a staging web build (NEXT_PUBLIC_STAGING=1), like staging-changelog.spec.ts.
test.skip(process.env.NEXT_PUBLIC_STAGING !== "1", "needs a staging web build");

const IN_STAGING = "factory:in-staging";
const PIPELINE = "factory-bot";
const repoData: ChangelogRepoData = {
  prs: [
    {
      number: 7,
      title: "Add setlist export",
      url: "https://github.test/pull/7",
      headSha: "aaaaaaa",
      isCrossRepository: false,
      stagingState: "success",
      issues: [
        {
          number: 70,
          title: "Export setlists",
          url: "https://github.test/issues/70",
          labels: [IN_STAGING],
          openPath: null,
        },
      ],
      commits: [],
    },
  ],
};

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
  await testApi.setChangelog(repoData);
  const react = (commentId: number, content: string, login = PIPELINE) =>
    control.post("/__test__/github-tickets/reactions", {
      data: { commentId, content, login },
    });
  const comments = async (): Promise<{ id: number }[]> =>
    (await control.get("/__test__/github-tickets/comments")).json();
  return { control, react, comments };
}

const POLL_MS = 5_000;
const isStatusCall = (url: string) => url.includes("/feedback/status");

async function openPanel(page: Page) {
  await page.getByTestId("staging-changelog-button").click();
  await expect(page.getByTestId("staging-group")).toBeVisible();
}

// Resolves with the answer to the next status poll.
async function poll(page: Page) {
  const [res] = await Promise.all([
    page.waitForResponse((r) => isStatusCall(r.url())),
    page.clock.fastForward(POLL_MS + 100),
  ]);
  return (await res.json()) as { notes: { status: string }[] };
}

test("a note's icon follows the pipeline's reactions, polling only while the panel is open", async ({
  page,
  loginAs,
  testApi,
}) => {
  const { control, react, comments } = await setup(loginAs, testApi);
  const post = await page.request.post(`${API_URL}/feedback`, {
    data: { message: "Export drops the last row", ticket: 70 },
  });
  expect(post.status()).toBe(201);
  const [{ id }] = await comments();
  let calls = 0;
  page.on("request", (r) => {
    if (isStatusCall(r.url())) calls++;
  });

  await page.clock.install();
  await page.goto("/events");
  await openPanel(page);
  const note = page.getByTestId("staging-group").getByTestId("staging-note");
  await expect(note).toHaveCount(1);
  await expect(note).toContainText("Export drops the last row");
  await expect(note).toHaveAttribute("data-status", "none");
  await expect(note.getByRole("img", { name: "Not seen yet" })).toBeVisible();

  // Reactions from anyone but the pipeline's login change nothing.
  await react(id, "rocket", "someone-else");
  expect((await poll(page)).notes[0]!.status).toBe("none");
  await expect(note).toHaveAttribute("data-status", "none");

  await react(id, "eyes");
  await poll(page);
  await expect(note).toHaveAttribute("data-status", "eyes");
  await expect(note.getByRole("img", { name: "Picked up" })).toBeVisible();

  await react(id, "rocket");
  await poll(page);
  await expect(note).toHaveAttribute("data-status", "rocket");
  await expect(
    note.getByRole("img", { name: "Fix live on staging" }),
  ).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(page.getByTestId("staging-changelog-sheet")).toBeHidden();
  const before = calls;
  await page.clock.fastForward(POLL_MS * 4);
  await page.waitForTimeout(500);
  expect(calls).toBe(before);
  await control.dispose();
});

test("a note sent from the panel shows at once as not seen and is not duplicated once listed", async ({
  page,
  loginAs,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "desktop only, like the other ticket feedback sends");
  const { control, react, comments } = await setup(loginAs, testApi);
  await page.clock.install();
  await page.goto("/events");
  await openPanel(page);
  await page.getByRole("button", { name: "Send feedback on this" }).click();
  const sheet = page.getByTestId("feedback-sheet");
  await sheet.getByLabel("Message").fill("Button label is cut off");
  await sheet.getByRole("button", { name: "Send", exact: true }).click();
  await expect(page.getByTestId("feedback-sent")).toBeVisible();
  await sheet.getByRole("button", { name: "Done" }).click();

  await openPanel(page);
  const note = page.getByTestId("staging-group").getByTestId("staging-note");
  await expect(note).toHaveCount(1);
  await expect(note).toContainText("Button label is cut off");
  await expect(note).toHaveAttribute("data-status", "none");
  await expect.poll(async () => (await comments()).length).toBe(1);

  // The reaction also drops the api's notes cache, so the next poll lists the note.
  await react((await comments())[0]!.id, "eyes");
  expect((await poll(page)).notes).toHaveLength(1);
  await expect(note).toHaveAttribute("data-status", "eyes");
  await expect(note).toHaveCount(1);
  await control.dispose();
});

test("a checklist item shows as deployed and Mark tested flips it and adds the +1", async ({
  page,
  loginAs,
  testApi,
}) => {
  const { control, react } = await setup(loginAs, testApi);
  const seed = await control.post("/__test__/github-tickets/comments", {
    data: {
      issue: 70,
      author: PIPELINE,
      body: "<!-- greenroom-staging-checklist v1 -->\n> Export a setlist as PDF",
    },
  });
  const { id } = await seed.json();
  await control.post("/__test__/github-tickets/comments", {
    data: {
      issue: 70,
      author: "stranger",
      body: "<!-- greenroom-staging-checklist v1 -->\n> Forged item",
    },
  });
  await react(id, "rocket");

  await page.clock.install();
  await page.goto("/events");
  await openPanel(page);
  const items = page.getByTestId("staging-checklist-item");
  await expect(items).toHaveCount(1);
  await expect(items).toContainText("Export a setlist as PDF");
  await expect(items).toHaveAttribute("data-status", "rocket");
  await expect(
    items.getByRole("img", { name: "Fix live on staging" }),
  ).toBeVisible();

  await items.getByRole("button", { name: /Mark tested/ }).click();
  await expect(items).toHaveAttribute("data-status", "tested");
  await expect(items.getByRole("img", { name: "Tested" })).toBeVisible();
  await expect(items.getByRole("button", { name: /Mark tested/ })).toHaveCount(
    0,
  );

  await expect
    .poll(async () => {
      const all = await (
        await control.get("/__test__/github-tickets/comments")
      ).json();
      return all.find((c: { id: number }) => c.id === id).reactions;
    })
    .toEqual([
      { content: "rocket", login: PIPELINE },
      { content: "+1", login: "greenroom-app" },
    ]);
  // The api's own read agrees once the poll refreshes.
  await poll(page);
  await expect(items).toHaveAttribute("data-status", "tested");
  await control.dispose();
});

test("only the feedback owner reads notes, and only for staged issues", async ({
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "API-level check, desktop only");
  const as = async (email: string) => {
    const { user, cookie } = await testApi.login(email);
    const api = await pwRequest.newContext({
      baseURL: API_URL,
      extraHTTPHeaders: { Cookie: `${cookie.name}=${cookie.value}` },
    });
    return { user, api };
  };
  const owner = await as("status-owner@example.com");
  const member = await as("status-member@example.com");
  const control = await pwRequest.newContext({ baseURL: API_URL });
  await control.post("/__test__/github-tickets/owners", {
    data: { ids: [owner.user.id] },
  });
  // Issue 71 carries the label but is not in the changelog.
  for (const number of [70, 71]) {
    await control.post("/__test__/github-tickets/issues", {
      data: { number, labels: [IN_STAGING] },
    });
  }
  await testApi.setChangelog(repoData);
  for (const ticket of [70, 71]) {
    const res = await owner.api.post("/feedback", {
      data: { message: `note on ${ticket}`, ticket },
    });
    expect(res.status()).toBe(201);
  }
  const item = await control.post("/__test__/github-tickets/comments", {
    data: {
      issue: 70,
      author: PIPELINE,
      body: "<!-- greenroom-staging-checklist v1 -->\n> Check it",
    },
  });
  const { id } = await item.json();
  const tested = `/feedback/checklist/${id}/tested`;
  expect((await member.api.post(tested)).status()).toBe(403);
  expect(
    (await owner.api.post("/feedback/checklist/abc/tested")).status(),
  ).toBe(400);
  expect(
    (await owner.api.post("/feedback/checklist/9999/tested")).status(),
  ).toBe(404);
  expect((await owner.api.post(tested)).status()).toBe(200);
  expect((await owner.api.post(tested)).status()).toBe(200);
  const denied = await member.api.get("/feedback/status");
  expect(denied.status()).toBe(403);
  expect((await denied.json()).code).toBe("FEEDBACK_TICKET_NOT_ALLOWED");
  const res = await owner.api.get("/feedback/status");
  expect((await res.json()).notes).toEqual([
    expect.objectContaining({ issue: 70, note: "note on 70", status: "none" }),
  ]);
  await control.dispose();
});

test("Approve for prod confirms, posts one comment and follows the pipeline's reactions", async ({
  page,
  loginAs,
  testApi,
}) => {
  test.setTimeout(90_000);
  const { control, react } = await setup(loginAs, testApi);
  await control.post("/__test__/github-tickets/comments", {
    data: {
      issue: 70,
      author: PIPELINE,
      body: "<!-- greenroom-staging-checklist v1 -->\n> Export a setlist",
    },
  });
  const approvals = async () => {
    const res = await control.get("/__test__/github-tickets/comments");
    const all: { id: number; body: string }[] = await res.json();
    return all.filter((c) => c.body.includes("greenroom-staging-approval"));
  };

  await page.clock.install();
  await page.goto("/events");
  await openPanel(page);
  const row = page.getByTestId("staging-approval");
  const button = row.getByRole("button", { name: "Approve for prod" });
  const dialog = page.getByRole("alertdialog");
  await button.click();
  await expect(dialog).toContainText("1 checklist item is still untested.");
  await expect(dialog).toContainText("Build aaaaaaa");
  // Escape closes the confirm and leaves the panel open.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await expect(page.getByTestId("staging-changelog-sheet")).toBeVisible();

  // The head moved on the server: refused, with a toast and the button back.
  await testApi.setChangelog({
    prs: [{ ...repoData.prs![0]!, headSha: "bbbbbbb" }],
  });
  await button.click();
  const refetched = page.waitForResponse((r) =>
    r.url().includes("/staging/changelog"),
  );
  await dialog.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(page.getByTestId("staging-approve-error")).toBeVisible();
  await refetched;
  await expect(button).toBeEnabled();
  // e2e-snapshot-read: the refusal has already answered
  expect(await approvals()).toHaveLength(0);

  // The refusal refetched the changelog. A head that changes under an open
  // confirm is called out and cannot be approved from it.
  const approve = dialog.getByRole("button", { name: "Approve", exact: true });
  await button.click();
  await expect(dialog).toContainText("Build bbbbbbb");
  await expect(approve).toBeEnabled();
  await testApi.setChangelog({
    prs: [{ ...repoData.prs![0]!, headSha: "ccccccc" }],
  });
  await page.clock.fastForward(61_000);
  await expect(dialog).toContainText("The PR has a newer commit.");
  await expect(dialog).toContainText("Build bbbbbbb");
  await expect(approve).toBeDisabled();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await button.click();
  await expect(dialog).toContainText("Build ccccccc");
  await approve.click();
  await expect(row).toHaveAttribute("data-status", "none");
  await expect(
    row.getByRole("img", { name: "Approved, not seen yet" }),
  ).toBeVisible();
  await expect(button).toHaveCount(0);
  const [comment, ...rest] = await approvals();
  expect(rest).toHaveLength(0);
  expect(comment!.body).toContain("- Build: `ccccccc`");

  await react(comment!.id, "eyes");
  await poll(page);
  await expect(
    row.getByRole("img", { name: "Approval picked up" }),
  ).toBeVisible();
  await react(comment!.id, "rocket");
  await poll(page);
  await expect(row.getByRole("img", { name: "Live on prod" })).toBeVisible();
  await control.dispose();
});

test("the confirm for a PR closing several issues names the others and counts all items", async ({
  page,
  loginAs,
  testApi,
}) => {
  test.setTimeout(60_000);
  const { control } = await setup(loginAs, testApi);
  await control.post("/__test__/github-tickets/issues", {
    data: { number: 71, labels: [IN_STAGING] },
  });
  for (const issue of [70, 71]) {
    await control.post("/__test__/github-tickets/comments", {
      data: {
        issue,
        author: PIPELINE,
        body: "<!-- greenroom-staging-checklist v1 -->\n> Check it",
      },
    });
  }
  const pr = repoData.prs![0]!;
  const other = { ...pr.issues[0]!, number: 71, title: "Import setlists" };
  await testApi.setChangelog({
    prs: [{ ...pr, issues: [...pr.issues, other] }],
  });

  await page.goto("/events");
  await openPanel(page);
  await expect(page.getByTestId("staging-checklist-item")).toHaveCount(2);
  await page.getByRole("button", { name: "Approve for prod #70" }).click();
  const dialog = page.getByRole("alertdialog");
  await expect(dialog).toContainText(
    "Approving ships the whole PR, including #71 Import setlists.",
  );
  await expect(dialog).toContainText("2 checklist items are still untested.");
  await control.dispose();
});

test("approving is refused for non-owners and unstaged issues", async ({
  testApi,
  loginAs,
  page,
  isMobile,
}) => {
  test.skip(isMobile, "API-level check, desktop only");
  const { control, comments } = await setup(loginAs, testApi);
  const approve = (issue: number, headSha = "aaaaaaa") =>
    page.request.post(`${API_URL}/feedback/tickets/${issue}/approval`, {
      data: { headSha },
    });
  await control.post("/__test__/github-tickets/issues", {
    data: { number: 71, labels: [] },
  });
  expect((await approve(71)).status()).toBe(409);
  expect((await approve(70, "ccccccc")).status()).toBe(409);
  const both = await Promise.all([approve(70), approve(70)]);
  expect(both.map((r) => r.status())).toEqual([200, 200]);
  // e2e-snapshot-read: both requests have already answered
  expect(await comments()).toHaveLength(1);
  await control.post("/__test__/github-tickets/owners", { data: { ids: [] } });
  expect((await approve(70)).status()).toBe(403);
  await control.dispose();
});
