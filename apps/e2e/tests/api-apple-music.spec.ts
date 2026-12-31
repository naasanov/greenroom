import { appleMusicConnections } from "@greenroom/db";
import { API_URL, WEB_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import { apiWithCookie } from "./spotify-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const PATH = "/integrations/apple-music";
const TOKEN = "fake-music-user-ana";

async function client(testApi: TestApi, email = "ana@example.com") {
  const { user, cookie } = await testApi.login(email);
  return { user, api: await apiWithCookie(cookie) };
}

test("every route needs a session", async ({ playwright }) => {
  const anon = await playwright.request.newContext({ baseURL: API_URL });
  expect((await anon.get(PATH)).status()).toBe(401);
  expect((await anon.get(`${PATH}/developer-token`)).status()).toBe(401);
  const put = await anon.put(PATH, { data: { userToken: TOKEN } });
  expect(put.status()).toBe(401);
  expect((await anon.delete(PATH)).status()).toBe(401);
  await anon.dispose();
});

test("the browser token is limited to the web origin and not cached", async ({
  testApi,
}) => {
  const { api } = await client(testApi);
  const res = await api.get(`${PATH}/developer-token`);
  expect(res.headers()["cache-control"]).toBe("no-store");
  expect(await res.json()).toEqual({
    token: `fake-developer-token:${new URL(WEB_URL).origin}`,
  });
  await api.dispose();
});

test("connect stores the token encrypted, per user, and disconnect removes it", async ({
  testApi,
  db,
}) => {
  const ana = await client(testApi);
  const ben = await client(testApi, "ben@example.com");
  const connect = await ana.api.put(PATH, { data: { userToken: TOKEN } });
  expect(connect.status()).toBe(204);
  expect(await (await ana.api.get(PATH)).json()).toEqual({
    available: true,
    connected: true,
    fake: true,
  });
  expect(await (await ben.api.get(PATH)).json()).toMatchObject({
    connected: false,
  });

  const rows = await db.select().from(appleMusicConnections);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({ userId: ana.user.id, storefront: "us" });
  expect(rows[0]!.userTokenEncrypted).toMatch(/^v1\./);
  expect(rows[0]!.userTokenEncrypted).not.toContain(TOKEN);

  // Connecting again replaces the row.
  await ana.api.put(PATH, { data: { userToken: `${TOKEN}-2` } });
  expect(await db.select().from(appleMusicConnections)).toHaveLength(1);

  // Someone else disconnecting leaves it alone.
  await ben.api.delete(PATH);
  expect(await db.select().from(appleMusicConnections)).toHaveLength(1);
  expect((await ana.api.delete(PATH)).status()).toBe(204);
  expect(await db.select().from(appleMusicConnections)).toHaveLength(0);
  await ana.api.dispose();
  await ben.api.dispose();
});

test("a token Apple refuses, or none, is not stored", async ({
  testApi,
  db,
}) => {
  const { api } = await client(testApi);
  const refused = await api.put(PATH, { data: { userToken: "not-a-token" } });
  expect(refused.status()).toBe(400);
  expect(await refused.json()).toMatchObject({
    code: "APPLE_MUSIC_CONNECT_FAILED",
  });
  expect((await api.put(PATH, { data: {} })).status()).toBe(400);
  expect(await db.select().from(appleMusicConnections)).toHaveLength(0);
  await api.dispose();
});

test("without server settings the feature reports itself unavailable", async ({
  testApi,
}) => {
  const { api } = await client(testApi);
  await testApi.setAppleMusicAvailable(false);
  expect(await (await api.get(PATH)).json()).toMatchObject({
    available: false,
    connected: false,
  });
  expect((await api.get(`${PATH}/developer-token`)).status()).toBe(404);
  const put = await api.put(PATH, { data: { userToken: TOKEN } });
  expect(put.status()).toBe(404);
  await api.dispose();
});
