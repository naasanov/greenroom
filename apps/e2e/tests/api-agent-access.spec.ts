import { randomUUID } from "node:crypto";
import { request as pwRequest, type APIRequestContext } from "@playwright/test";
import { API_URL, WEB_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import { E2E_AGENT_TOKEN } from "../src/servers.js";
import type { TestApi } from "../src/test-api.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const CODE = "AGENT_ROUTE_NOT_ALLOWED";

interface Setup {
  userId: string;
  bandId: string;
  otherBandId: string;
  owner: APIRequestContext;
  agent: APIRequestContext;
}

/** An owner in the agent band and a second band, with the agent pointed at the first. */
async function setup(testApi: TestApi): Promise<Setup> {
  const { user, cookie } = await testApi.login("agent-owner@example.com");
  const owner = await pwRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Cookie: `${cookie.name}=${cookie.value}` },
  });
  const make = async (name: string): Promise<string> => {
    const res = await owner.post("/bands", { data: { name } });
    expect(res.status(), await res.text()).toBe(201);
    return ((await res.json()) as { id: string }).id;
  };
  const bandId = await make("Agent test band");
  const otherBandId = await make("Other band");
  await testApi.setAgentConfig({ bandId, userId: user.id });
  const agent = await pwRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Authorization: `Bearer ${E2E_AGENT_TOKEN}` },
  });
  return { userId: user.id, bandId, otherBandId, owner, agent };
}

const fill = (path: string, bandId: string): string =>
  path.replace(/:(\w+)/g, (_m, name: string) =>
    name === "bandId" ? bandId : randomUUID(),
  );

async function send(
  api: APIRequestContext,
  method: string,
  url: string,
): Promise<{ status: number; code?: string }> {
  const res = await api.fetch(url, {
    method,
    ...(method === "GET" ? {} : { data: {} }),
  });
  let code: string | undefined;
  try {
    code = ((await res.json()) as { code?: string }).code;
  } catch {
    // Non-JSON body.
  }
  return { status: res.status(), code };
}

test("every route not on the allowlist refuses the agent token", async ({
  testApi,
}) => {
  const s = await setup(testApi);
  const { routes, allowed } = await testApi.agentRoutes();
  expect(routes.length).toBeGreaterThan(80);
  const allowedKeys = new Set(allowed.map((r) => `${r.method} ${r.path}`));
  // Every allowlist entry must exist as a real route, so typos cannot hide a gap.
  const live = new Set(routes.map((r) => `${r.method} ${r.path}`));
  for (const k of allowedKeys)
    expect(live.has(k), `stale entry ${k}`).toBe(true);

  const refused: string[] = [];
  for (const r of routes) {
    if (allowedKeys.has(`${r.method} ${r.path}`)) continue;
    if (r.path.startsWith("/__test__")) continue;
    // The mint route is bearer-only and covered by the session test.
    if (r.path === "/staging/agent/session") continue;
    const out = await send(s.agent, r.method, fill(r.path, s.bandId));
    if (out.status !== 403 || out.code !== CODE)
      refused.push(`${r.method} ${r.path} -> ${out.status} ${out.code}`);
  }
  expect(refused).toEqual([]);

  const testRoute = await send(s.agent, "POST", "/__test__/reset");
  expect(testRoute).toEqual({ status: 403, code: CODE });
  // The refused reset did not wipe the database.
  expect((await s.owner.get("/bands")).status()).toBe(200);
});

test("allowed band routes refuse any other band", async ({ testApi }) => {
  const s = await setup(testApi);
  const { allowed } = await testApi.agentRoutes();
  const failures: string[] = [];
  for (const r of allowed.filter((a) => a.scope === "band")) {
    for (const other of [s.otherBandId, randomUUID()]) {
      const out = await send(s.agent, r.method, fill(r.path, other));
      if (out.status !== 403 || out.code !== CODE)
        failures.push(`${r.method} ${r.path} -> ${out.status}`);
    }
  }
  expect(failures).toEqual([]);
});

test("the allowlist has none of the excluded routes", async ({ testApi }) => {
  const { allowed } = await testApi.agentRoutes();
  const banned = [
    "picker",
    "link-folder",
    "invite",
    "upload-links",
    "calendar-feed",
    "public-calendar",
    "feedback",
    "chords",
    "places",
    "/spotify",
    "/youtube",
    "/__test__",
    "/webhooks",
    "/export",
  ];
  for (const r of allowed) {
    for (const b of banned)
      expect(r.path, `${r.method} ${r.path}`).not.toContain(b);
    if (r.path.includes("integrations/")) {
      expect(`${r.method} ${r.path}`).toBe(
        "GET /bands/:bandId/integrations/google/drive/status",
      );
    }
    if (r.path.includes("/me/")) {
      expect(`${r.method} ${r.path}`).toBe("PUT /me/current-band");
    }
    expect(`${r.method} ${r.path}`).not.toBe("DELETE /bands/:bandId");
    expect(r.path.startsWith("/users")).toBe(false);
  }
});

test("the bearer token creates and reads test data as the owner", async ({
  testApi,
}) => {
  const s = await setup(testApi);
  const song = await s.agent.post(`/bands/${s.bandId}/songs`, {
    data: { title: "Agent Song" },
  });
  expect(song.status(), await song.text()).toBe(201);
  const songId = ((await song.json()) as { id: string }).id;
  const gig = await s.agent.post(`/bands/${s.bandId}/gigs`, {
    data: {
      title: "Agent Gig",
      date: "2030-05-01",
      allDay: true,
      timeZone: "America/New_York",
    },
  });
  expect(gig.status(), await gig.text()).toBe(201);
  const gigId = ((await gig.json()) as { id: string }).id;
  expect(
    (await s.agent.get(`/bands/${s.bandId}/songs/${songId}`)).status(),
  ).toBe(200);
  expect((await s.agent.get(`/bands/${s.bandId}/gigs/${gigId}`)).status()).toBe(
    200,
  );

  const me = await s.agent.get("/auth/me");
  expect(me.status()).toBe(200);
  const meBody = (await me.json()) as { id: string; lastBandId: string | null };
  expect(meBody.id).toBe(s.userId);
  expect([null, s.bandId]).toContain(meBody.lastBandId);

  // The owner belongs to a second band, yet the agent sees only the agent band.
  const ownerBands = (await (await s.owner.get("/bands")).json()) as {
    id: string;
  }[];
  expect(ownerBands).toHaveLength(2);
  const agentBands = (await (await s.agent.get("/bands")).json()) as {
    id: string;
  }[];
  expect(agentBands.map((b) => b.id)).toEqual([s.bandId]);

  const setOther = await s.agent.put("/me/current-band", {
    data: { bandId: s.otherBandId },
  });
  expect(setOther.status()).toBe(403);
  const setOwn = await s.agent.put("/me/current-band", {
    data: { bandId: s.bandId },
  });
  expect(setOwn.status()).toBe(204);
});

test("a minted session cookie follows the same allowlist", async ({
  testApi,
}) => {
  const s = await setup(testApi);
  const res = await s.agent.post("/staging/agent/session");
  expect(res.status(), await res.text()).toBe(201);
  const cookie = (await res.json()) as {
    name: string;
    value: string;
    domain: string;
    path: string;
    expiresAt: string;
    httpOnly: boolean;
    sameSite: string;
  };
  expect(cookie.httpOnly).toBe(true);
  expect(cookie.sameSite).toBe("Lax");
  const ttl = new Date(cookie.expiresAt).getTime() - Date.now();
  expect(ttl).toBeGreaterThan(3_500_000);
  expect(ttl).toBeLessThanOrEqual(3_600_000);
  expect(JSON.stringify(cookie)).not.toContain(E2E_AGENT_TOKEN);

  const asCookie = (value: string) =>
    pwRequest.newContext({
      baseURL: API_URL,
      extraHTTPHeaders: { Cookie: `${cookie.name}=${value}` },
    });
  const jar = await asCookie(cookie.value);
  expect((await jar.get(`/bands/${s.bandId}/songs`)).status()).toBe(200);
  expect(await send(jar, "POST", `/bands/${s.bandId}/leave`)).toEqual({
    status: 403,
    code: CODE,
  });
  expect(await send(jar, "GET", `/bands/${s.otherBandId}/songs`)).toEqual({
    status: 403,
    code: CODE,
  });
  // A cookie agent cannot mint another session.
  expect((await jar.post("/staging/agent/session")).status()).toBe(403);

  const sig = cookie.value.split(".")[3]!;
  const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
  const tampered = await asCookie(cookie.value.replace(sig, flipped));
  expect((await tampered.get(`/bands/${s.bandId}/songs`)).status()).toBe(401);
  const forged = await asCookie("agent1.1.abc.def");
  expect((await forged.get("/auth/me")).status()).toBe(401);
});

test("a wrong bearer token is treated as unauthenticated", async ({
  testApi,
}) => {
  const s = await setup(testApi);
  const wrong = await pwRequest.newContext({
    baseURL: API_URL,
    extraHTTPHeaders: { Authorization: `Bearer ${E2E_AGENT_TOKEN}x` },
  });
  expect((await wrong.get(`/bands/${s.bandId}/songs`)).status()).toBe(401);
  expect((await wrong.post("/staging/agent/session")).status()).toBe(401);
  const bare = await pwRequest.newContext({ baseURL: API_URL });
  expect((await bare.post("/staging/agent/session")).status()).toBe(401);
});

test("the minted cookie renders the band in a browser", async ({
  testApi,
  page,
  context,
}) => {
  const s = await setup(testApi);
  const song = await s.agent.post(`/bands/${s.bandId}/songs`, {
    data: { title: "Cookie Anthem" },
  });
  expect(song.status()).toBe(201);
  const cookie = (await (
    await s.agent.post("/staging/agent/session")
  ).json()) as {
    name: string;
    value: string;
    domain: string;
    path: string;
    expiresAt: string;
  };
  await context.addCookies([
    {
      name: cookie.name,
      value: cookie.value,
      domain: cookie.domain,
      path: cookie.path,
      expires: Math.floor(new Date(cookie.expiresAt).getTime() / 1000),
      httpOnly: true,
      sameSite: "Lax",
    },
  ]);
  await page.goto(`${WEB_URL}/library`);
  await expect(page.getByText("Cookie Anthem")).toBeVisible({
    timeout: 30_000,
  });
});
