import type { BandSeedResult } from "@greenroom/db";
import {
  BANDS,
  SONGS,
  USERS,
  appleMusicConnections,
  songLinks,
  songs,
} from "@greenroom/db";
import type { APIRequestContext } from "@playwright/test";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import { connectAppleMusic } from "./apple-music-helpers.js";
import {
  CATALOG_LINK,
  LIBRARY_LINK,
  addPlaylists,
} from "./apple-music-import-helpers.js";
import { apiAs } from "./library-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const BASE = `/bands/${BANDS.nightOwls.id}/songs`;

let seed: BandSeedResult;
test.beforeEach(async ({ testApi }) => {
  seed = await testApi.seed("band");
  await addPlaylists(testApi);
});

const check = (api: APIRequestContext, url: string) =>
  api.post(`${BASE}/import/check`, { data: { url } });

/** Starts an import and waits for its final counters. */
async function runImport(api: APIRequestContext, url: string) {
  const start = await api.post(`${BASE}/import`, { data: { url } });
  expect(start.status()).toBe(202);
  const { importId } = await start.json();
  const read = async () =>
    (await api.get(`${BASE}/imports/${importId}`)).json();
  await expect.poll(async () => (await read()).status).toBe("completed");
  return read();
}

test("a public playlist link imports without connecting Apple Music", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  expect(await (await check(api, CATALOG_LINK)).json()).toEqual({
    status: "importable",
    name: "Covers",
    trackCount: 1,
  });
  // e2e-snapshot-read: the import has already completed
  expect(await runImport(api, CATALOG_LINK)).toMatchObject({ added: 1 });
  const [song] = await db
    .select()
    .from(songs)
    .where(eq(songs.appleMusicId, "601"));
  expect(song).toMatchObject({
    title: "Paper Lantern",
    artist: "Somebody",
    durationSeconds: 201,
    spotifyTrackId: null,
  });
  expect(
    await db.select().from(songLinks).where(eq(songLinks.songId, song!.id)),
  ).toMatchObject([
    { label: "Apple Music", value: "https://music.apple.com/us/song/601" },
  ]);
  await api.dispose();
});

test("a library playlist needs the caller's own connection", async ({
  testApi,
}) => {
  const ava = await apiAs(testApi, USERS.ava.email);
  await connectAppleMusic(ava);
  const ben = await apiAs(testApi, USERS.ben.email);
  for (const res of [
    await check(ben, LIBRARY_LINK),
    await ben.post(`${BASE}/import`, { data: { url: LIBRARY_LINK } }),
    await ben.get(`${BASE}/import/apple-music/playlists`),
  ]) {
    expect(res.status()).toBe(409);
    expect(await res.json()).toMatchObject({
      code: "APPLE_MUSIC_LOGIN_REQUIRED",
    });
  }
  await ava.dispose();
  await ben.dispose();
});

test("a library playlist imports once, and uploads get no link", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await connectAppleMusic(api);
  const list = await api.get(`${BASE}/import/apple-music/playlists`);
  expect(await list.json()).toEqual({
    playlists: [{ id: "p.gigSet", name: "Gig Set" }],
  });
  // Harbor Lights is already seeded, so title and artist match it.
  // e2e-snapshot-read: the import has already completed
  expect(await runImport(api, LIBRARY_LINK)).toMatchObject({
    playlistName: "Gig Set",
    added: 2,
    skipped: 1,
    failed: 0,
  });
  const [upload] = await db
    .select()
    .from(songs)
    .where(eq(songs.title, "Garage Demo"));
  expect(upload).toMatchObject({
    artist: "The Night Owls",
    appleMusicId: null,
    imageUrl: null,
  });
  expect(
    await db.select().from(songLinks).where(eq(songLinks.songId, upload!.id)),
  ).toEqual([]);
  // e2e-snapshot-read: the import has already completed
  expect(await runImport(api, LIBRARY_LINK)).toMatchObject({
    added: 0,
    skipped: 3,
  });
  await api.dispose();
});

test("a song is matched by its Apple Music id or link under another name", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await db
    .update(songs)
    .set({ appleMusicId: "501" })
    .where(eq(songs.id, SONGS.lowTide.id));
  await db.insert(songLinks).values({
    songId: SONGS.redLine.id,
    label: "Apple Music",
    value: "https://music.apple.com/us/album/x/9?i=601",
    position: 5,
  });
  await connectAppleMusic(api);
  // e2e-snapshot-read: the import has already completed
  expect(await runImport(api, LIBRARY_LINK)).toMatchObject({
    added: 1,
    skipped: 2,
  });
  // e2e-snapshot-read: the import has already completed
  expect(await runImport(api, CATALOG_LINK)).toMatchObject({
    added: 0,
    skipped: 1,
  });
  await api.dispose();
});

test("removing the Apple Music link drops the imported id", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await runImport(api, CATALOG_LINK);
  const row = async () =>
    (await db.select().from(songs).where(eq(songs.title, "Paper Lantern")))[0]!;
  const res = await api.patch(`${BASE}/${(await row()).id}`, {
    data: { references: [] },
  });
  expect(res.status()).toBe(200);
  expect((await row()).appleMusicId).toBeNull();
  await api.dispose();
});

test("a missing playlist is invalid and cannot be imported", async ({
  testApi,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  const url = "https://music.apple.com/us/playlist/x/pl.u-nothing";
  expect(await (await check(api, url)).json()).toMatchObject({
    status: "invalid",
  });
  const start = await api.post(`${BASE}/import`, { data: { url } });
  expect(start.status()).toBe(404);
  await api.dispose();
});

test("an expired sign-in is removed, and no subscription keeps it", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await connectAppleMusic(api);
  const connections = () =>
    db
      .select()
      .from(appleMusicConnections)
      .where(eq(appleMusicConnections.userId, seed.users.ava.id));

  await testApi.setAppleMusicWriteFailure("no-subscription");
  const unsubscribed = await check(api, LIBRARY_LINK);
  expect(await unsubscribed.json()).toMatchObject({
    code: "APPLE_MUSIC_SUBSCRIPTION_REQUIRED",
  });
  // e2e-snapshot-read: the refused check has already answered
  expect(await connections()).toHaveLength(1);

  await testApi.setAppleMusicWriteFailure("expired");
  const expired = await check(api, LIBRARY_LINK);
  expect(await expired.json()).toMatchObject({
    code: "APPLE_MUSIC_LOGIN_REQUIRED",
  });
  // e2e-snapshot-read: the refused check has already answered
  expect(await connections()).toHaveLength(0);
  await api.dispose();
});

test("with Apple Music off its links are not playlist links", async ({
  testApi,
}) => {
  await testApi.setAppleMusicAvailable(false);
  const api = await apiAs(testApi, USERS.ava.email);
  expect(await (await check(api, CATALOG_LINK)).json()).toMatchObject({
    status: "invalid",
  });
  const start = await api.post(`${BASE}/import`, {
    data: { url: CATALOG_LINK },
  });
  expect(start.status()).toBe(400);
  await api.dispose();
});

test("check and import are rate limited, each on its own count", async ({
  testApi,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  const headers = { "x-test-ip": `import-limit-${crypto.randomUUID()}` };
  const post = (path: string) =>
    api.post(`${BASE}/${path}`, { data: { url: "not a link" }, headers });
  for (let i = 0; i < 30; i++) {
    expect((await post("import/check")).status()).toBe(200);
  }
  expect((await post("import/check")).status()).toBe(429);
  expect((await post("import")).status()).toBe(400);
  await api.dispose();
});

test("a playlist link without https is read, and is not one with Apple Music off", async ({
  testApi,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  const bare = CATALOG_LINK.replace("https://", "");
  expect(await (await check(api, bare)).json()).toMatchObject({
    status: "importable",
    name: "Covers",
  });
  const resolve = async () =>
    (
      await api.post(`${BASE}/resolve`, { data: { input: CATALOG_LINK } })
    ).json();
  // e2e-snapshot-read: the resolve call has already answered
  expect(await resolve()).toMatchObject({ kind: "playlist" });
  await testApi.setAppleMusicAvailable(false);
  // e2e-snapshot-read: the resolve call has already answered
  expect(await resolve()).toMatchObject({ kind: "search", candidates: [] });
  await api.dispose();
});
