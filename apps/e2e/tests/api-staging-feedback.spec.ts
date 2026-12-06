import { request as pwRequest, type APIRequestContext } from "@playwright/test";
import { API_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const IN_STAGING = "factory:in-staging";
const MARKER = "<!-- greenroom-staging-feedback v1 -->";

async function client(testApi: TestApi, email: string) {
  const { user, cookie } = await testApi.login(email);
  const api: APIRequestContext = await pwRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Cookie: `${cookie.name}=${cookie.value}` },
  });
  return { user, api };
}

let control: APIRequestContext;

test.beforeAll(async () => {
  control = await pwRequest.newContext({ baseURL: API_URL });
});

test.afterEach(async () => {
  await control.post("/__test__/github-tickets/owners", {
    data: { ids: null },
  });
});

test.afterAll(async () => {
  await control.dispose();
});

const seedIssue = (n: number, labels: string[], isPullRequest = false) =>
  control.post("/__test__/github-tickets/issues", {
    data: { number: n, labels, isPullRequest },
  });
const setOwners = (ids: string[] | null) =>
  control.post("/__test__/github-tickets/owners", { data: { ids } });
const comments = async (): Promise<
  { issue: number; body: string; url: string }[]
> => (await control.get("/__test__/github-tickets/comments")).json();

test("owner feedback with a staged ticket becomes an escaped comment", async ({
  testApi,
}) => {
  const { user, api } = await client(testApi, "owner@example.com");
  await setOwners([user.id]);
  await seedIssue(41, [IN_STAGING]);
  const res = await api.post("/feedback", {
    data: {
      message: `${MARKER}\r\n- Page: /forged\n<script>x</script>`,
      ticket: 41,
      pageUrl: "https://staging.greenroom.fyi/songs/1?file=2",
      buildSha: "abcdef1234",
    },
  });
  expect(res.status()).toBe(201);
  expect(await res.json()).toEqual({ ok: true });
  const [c, ...rest] = await comments();
  expect(rest).toHaveLength(0);
  expect(c!.issue).toBe(41);
  const lines = c!.body.split("\n");
  expect(lines[0]).toBe(MARKER);
  expect(c!.body.split(MARKER)).toHaveLength(2);
  expect(lines.filter((l) => l.startsWith("- Page:"))).toEqual([
    "- Page: `/songs/1?file=2`",
  ]);
  expect(lines).toContain("- Build: `abcdef1234`");
  expect(c!.body).toContain("> &lt;script&gt;x&lt;/script&gt;");
  expect(c!.body).not.toContain("<script>");
  expect(await testApi.githubIssues()).toHaveLength(0);
});

test("non-owner with a ticket is refused", async ({ testApi }) => {
  const owner = await client(testApi, "owner2@example.com");
  const { api } = await client(testApi, "member@example.com");
  await setOwners([owner.user.id]);
  await seedIssue(42, [IN_STAGING]);
  const res = await api.post("/feedback", {
    data: { message: "hi", ticket: 42 },
  });
  expect(res.status()).toBe(403);
  expect((await res.json()).code).toBe("FEEDBACK_TICKET_NOT_ALLOWED");
  expect(await comments()).toHaveLength(0);
  expect(await testApi.githubIssues()).toHaveLength(0);
});

test("owner is refused for unlabelled issues, PRs and unknown tickets", async ({
  testApi,
}) => {
  const { user, api } = await client(testApi, "owner3@example.com");
  await setOwners([user.id]);
  await seedIssue(43, []);
  await seedIssue(44, [IN_STAGING], true);
  for (const ticket of [43, 44, 4040]) {
    const res = await api.post("/feedback", {
      data: { message: "hi", ticket },
    });
    expect(res.status(), `ticket ${ticket}`).toBe(409);
    expect((await res.json()).code).toBe("FEEDBACK_TICKET_NOT_STAGED");
  }
  expect(await comments()).toHaveLength(0);
});

test("a retried submission is posted once", async ({ testApi }) => {
  const { user, api } = await client(testApi, "owner6@example.com");
  await setOwners([user.id]);
  await seedIssue(45, [IN_STAGING]);
  const data = {
    message: "once",
    ticket: 45,
    submissionId: "0b8e6a52-58c1-4a2e-9a7a-6d0f3c1b2e11",
  };
  for (const retry of [false, true]) {
    const res = await api.post("/feedback", { data: { ...data, retry } });
    expect(res.status()).toBe(201);
  }
  expect(await comments()).toHaveLength(1);
});

test("feedback without a ticket still opens an issue", async ({ testApi }) => {
  const { user, api } = await client(testApi, "owner4@example.com");
  await setOwners([user.id]);
  const res = await api.post("/feedback", { data: { message: "plain note" } });
  expect(res.status()).toBe(201);
  const [issue, ...rest] = await testApi.githubIssues();
  expect(rest).toHaveLength(0);
  expect(issue!.labels).toEqual(["feedback"]);
  expect(await comments()).toHaveLength(0);
});

test("changelog exposes safe open paths and per-user ticketFeedback", async ({
  testApi,
}) => {
  const owner = await client(testApi, "owner5@example.com");
  const other = await client(testApi, "member5@example.com");
  await setOwners([owner.user.id]);
  const link = (t: string) =>
    `<!-- greenroom-staging-link v1 -->\n${t}\n<!-- /greenroom-staging-link -->`;
  const bodies = [
    link("[Open on staging](/songs/abc?file=def)"),
    link("[Open](https://evil.example)"),
    link("[Open](//evil.example)"),
    "no link here",
  ];
  const res = await control.post("/__test__/github/changelog", {
    data: {
      prs: [
        {
          number: 1,
          title: "PR",
          url: "https://github.test/pull/1",
          headSha: "sha1",
          isCrossRepository: false,
          stagingState: "success",
          issues: bodies.map((body, i) => ({
            number: 100 + i,
            title: `Issue ${i}`,
            url: `https://github.test/issues/${100 + i}`,
            labels: [IN_STAGING],
            body,
          })),
          commits: [],
        },
      ],
    },
  });
  expect(res.ok()).toBe(true);
  const read = async (api: APIRequestContext) => {
    const r = await api.get("/staging/changelog");
    expect(r.status()).toBe(200);
    return r.json();
  };
  const asOwner = await read(owner.api);
  expect(asOwner.ticketFeedback).toBe(true);
  expect(
    asOwner.groups[0].issues.map(
      (i: { openPath: string | null }) => i.openPath,
    ),
  ).toEqual(["/songs/abc?file=def", null, null, null]);
  expect((await read(other.api)).ticketFeedback).toBe(false);
});
