import {
  songsterrSearchCache,
  songsterrSearchDays,
  songsterrToken,
  songTabChoices,
} from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import { apiAs } from "./library-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const HOUR = 60 * 60 * 1000;

async function setup(testApi: TestApi) {
  const api = await apiAs(testApi, "a@example.com");
  const band = await (
    await api.post("/bands", { data: { name: "The Foxes" } })
  ).json();
  const song = async (title: string, artist: string | null = "Fake Band") => {
    const res = await api.post(`/bands/${band.id}/songs`, {
      data: { title, artist },
    });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()).id as string;
  };
  const versions = async (songId: string) => {
    const res = await api.get(
      `/bands/${band.id}/songs/${songId}/songsterr/versions`,
    );
    expect(res.status(), await res.text()).toBe(200);
    return (await res.json()).versions as { songId: number }[];
  };
  const ids = async (songId: string) =>
    (await versions(songId)).map((v) => v.songId);
  const path = (songId: string) =>
    `/bands/${band.id}/songs/${songId}/songsterr`;
  const link = async (songId: string, as = api) => {
    const res = await as.get(path(songId));
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
  };
  return {
    api,
    bandId: band.id as string,
    song,
    versions,
    ids,
    link,
    path,
  };
}

const later = (testApi: TestApi, ms: number) =>
  testApi.setClock(new Date(Date.now() + ms));

test("matches, caches results and empty results for 30 days", async ({
  testApi,
  db,
}) => {
  const { api, bandId, song, versions, ids } = await setup(testApi);
  const wonderwall = await song("Wonderwall");
  const nothing = await song("Nothing Here");

  // e2e-snapshot-read: one direct API answer
  expect(await versions(wonderwall)).toMatchObject([
    { songId: 13, guitar: true, bass: true },
    { songId: 14, guitar: false, bass: true },
    { songId: 11, guitar: true, bass: false },
    { songId: 15, guitar: false, bass: false },
  ]);
  // e2e-snapshot-read: one direct API answer
  expect(await ids(nothing)).toEqual([]);
  await ids(wonderwall);
  await ids(nothing);
  expect((await testApi.songsterrCalls()).searches).toHaveLength(2);

  // Sessions also last 30 days, so the row is aged rather than the clock moved.
  await db
    .update(songsterrSearchCache)
    .set({ fetchedAt: new Date(Date.now() - 31 * 24 * HOUR) });
  await ids(wonderwall);
  expect((await testApi.songsterrCalls()).searches).toHaveLength(3);

  const missing = await api.get(
    `/bands/${bandId}/songs/00000000-0000-0000-0000-000000000000/songsterr`,
  );
  expect(missing.status()).toBe(404);
});

test("concurrent opens share one search", async ({ testApi }) => {
  const { song, ids } = await setup(testApi);
  const id = await song("Wonderwall");
  await testApi.setSongsterr({ searchDelayMs: 400 });
  const [a, b] = await Promise.all([ids(id), ids(id)]);
  expect(a).toEqual(b);
  expect((await testApi.songsterrCalls()).searches).toHaveLength(1);
});

test("failures are not cached and are retried after a short pause", async ({
  testApi,
}) => {
  const { song, ids } = await setup(testApi);
  const id = await song("Wonderwall");
  await testApi.setSongsterr({ mode: "failing" });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(id)).toEqual([]);
  await testApi.setSongsterr({ mode: "ok" });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(id)).toEqual([]);
  await later(testApi, 2 * 60 * 1000);
  // e2e-snapshot-read: one direct API answer
  expect(await ids(id)).toEqual([13, 14, 11, 15]);
  expect((await testApi.songsterrCalls()).searches).toHaveLength(2);
});

test("a refused search pauses all searches for an hour and is counted", async ({
  testApi,
  db,
}) => {
  const { song, ids } = await setup(testApi);
  const first = await song("Wonderwall");
  const second = await song("Wonderwall", null);
  await testApi.setSongsterr({ mode: "refusing" });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(first)).toEqual([]);
  await testApi.setSongsterr({ mode: "ok" });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(second)).toEqual([]);
  expect((await testApi.songsterrCalls()).searches).toHaveLength(1);
  expect(await db.select().from(songsterrSearchDays)).toMatchObject([
    { searches: 1, refused: 1 },
  ]);

  await later(testApi, HOUR + 60_000);
  // e2e-snapshot-read: one direct API answer
  expect(await ids(second)).not.toEqual([]);
});

test("the rotated token is stored encrypted and concurrent refreshes spend it once", async ({
  testApi,
  db,
}) => {
  const { song, ids } = await setup(testApi);
  await ids(await song("Wonderwall"));
  const [before] = await db.select().from(songsterrToken);
  expect(before!.refreshTokenEncrypted.startsWith("v1.")).toBe(true);
  expect(before!.refreshTokenEncrypted).not.toContain("fake-songsterr");
  expect(before!.accessTokenEncrypted!.startsWith("v1.")).toBe(true);

  await later(testApi, 2 * HOUR);
  await testApi.setSongsterr({ refreshDelayMs: 500 });
  const tokens = await testApi.concurrentSongsterrTokens();
  expect(tokens).toEqual([
    "fake-songsterr-access-2",
    "fake-songsterr-access-2",
  ]);
  expect((await testApi.songsterrCalls()).refreshes).toBe(2);
  const [after] = await db.select().from(songsterrToken);
  expect(after!.refreshTokenEncrypted).not.toBe(before!.refreshTokenEncrypted);
  expect(after!.deadAt).toBeNull();
});

test("two first uses create one row and refresh once", async ({ testApi }) => {
  await testApi.setSongsterr({ refreshDelayMs: 500 });
  const tokens = await testApi.concurrentSongsterrTokens();
  expect(tokens).toEqual([
    "fake-songsterr-access-1",
    "fake-songsterr-access-1",
  ]);
  expect((await testApi.songsterrCalls()).refreshes).toBe(1);
});

test("a rejected access token is renewed once", async ({ testApi }) => {
  const { song, ids } = await setup(testApi);
  await testApi.setSongsterr({ rejectSearches: 1 });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(await song("Wonderwall"))).toEqual([13, 14, 11, 15]);
  expect((await testApi.songsterrCalls()).refreshes).toBe(2);
});

test("a dead sign-in shows nothing until a new one; an old value never returns", async ({
  testApi,
  db,
}) => {
  const { song, ids } = await setup(testApi);
  const id = await song("Wonderwall");
  await testApi.setSongsterr({ refreshToken: "not-a-token" });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(id)).toEqual([]);
  // e2e-snapshot-read: one direct API answer
  expect(await ids(id)).toEqual([]);
  expect((await testApi.songsterrCalls()).refreshes).toBe(1);
  expect((await db.select().from(songsterrToken))[0]!.deadAt).not.toBeNull();

  await testApi.setSongsterr({ refreshToken: "fake-songsterr-refresh-new" });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(id)).toEqual([13, 14, 11, 15]);
  expect((await testApi.songsterrCalls()).refreshes).toBe(2);

  // A process still holding the earlier value keeps using the newer row.
  await testApi.setSongsterr({ refreshToken: "not-a-token" });
  await later(testApi, 2 * HOUR);
  expect(await testApi.concurrentSongsterrTokens()).toEqual([
    "fake-songsterr-access-2",
    "fake-songsterr-access-2",
  ]);
});

test("unset settings show nothing and make no calls", async ({ testApi }) => {
  const { song, ids } = await setup(testApi);
  await testApi.setSongsterr({ refreshToken: "" });
  // e2e-snapshot-read: one direct API answer
  expect(await ids(await song("Wonderwall"))).toEqual([]);
  expect(await testApi.songsterrCalls()).toEqual({
    searches: [],
    refreshes: 0,
  });
});

const TAB = (n: number) => `https://www.songsterr.com/a/wsa/fake-tab-s${n}`;
const PASTED = "https://www.songsterr.com/a/wsa/our-own-bass-tab-s99t5";

test("only an explicit pick is saved, and it survives the cache and lost settings", async ({
  testApi,
  db,
}) => {
  const { api, song, link, path } = await setup(testApi);
  const id = await song("Wonderwall");
  // e2e-snapshot-read: one direct API answer
  expect(await link(id)).toEqual({
    enabled: true,
    current: { url: TAB(13), title: "Wonderwall" },
    custom: false,
  });
  expect(await db.select().from(songTabChoices)).toEqual([]);

  const saved = await api.put(path(id), { data: { url: `${TAB(11)}?x=1` } });
  expect(saved.status(), await saved.text()).toBe(200);
  const chosen = {
    enabled: true,
    current: { url: TAB(11), title: "Wonderwall (Fingerstyle)" },
    custom: false,
  };
  expect(await saved.json()).toEqual(chosen);
  expect(await db.select().from(songTabChoices)).toMatchObject([
    { url: TAB(11), guitar: true, bass: false, custom: false },
  ]);

  await db.delete(songsterrSearchCache);
  // e2e-snapshot-read: one direct API answer
  expect(await link(id)).toEqual(chosen);
  await testApi.setSongsterr({ refreshToken: "" });
  // e2e-snapshot-read: one direct API answer
  expect(await link(id)).toEqual({ ...chosen, enabled: false });
  expect((await testApi.songsterrCalls()).searches).toHaveLength(1);
});

test("a pasted link is validated, kept as custom and never searched for", async ({
  testApi,
}) => {
  const { api, song, link, path } = await setup(testApi);
  const id = await song("Nothing Here");
  for (const url of [
    PASTED.replace("https:", "http:"),
    PASTED.replace("www.songsterr.com", "evil.example"),
    PASTED.replace("https://", "https://user:pw@"),
    "https://www.songsterr.com/a/wsa/just-a-page",
    "nonsense",
  ]) {
    const res = await api.put(path(id), { data: { url } });
    expect(res.status(), url).toBe(400);
    expect((await res.json()).code).toBe("SONGSTERR_INVALID_LINK");
  }
  const res = await api.put(path(id), { data: { url: `${PASTED}#top` } });
  expect(res.status(), await res.text()).toBe(200);
  // e2e-snapshot-read: one direct API answer
  expect(await link(id)).toEqual({
    enabled: true,
    current: { url: PASTED, title: null },
    custom: true,
  });
  expect((await testApi.songsterrCalls()).searches).toEqual([]);
});

test("a Songsterr reference on the song wins over the best match", async ({
  testApi,
}) => {
  const { api, bandId, link } = await setup(testApi);
  const res = await api.post(`/bands/${bandId}/songs`, {
    data: {
      title: "Wonderwall",
      artist: "Fake Band",
      references: [{ label: "Tabs", value: PASTED }],
    },
  });
  const { id } = await res.json();
  // e2e-snapshot-read: one direct API answer
  expect(await link(id)).toEqual({
    enabled: true,
    current: { url: PASTED, title: null },
    custom: false,
  });
  expect((await testApi.songsterrCalls()).searches).toEqual([]);
});

test("another band cannot read or save a song's link", async ({ testApi }) => {
  const { song, path } = await setup(testApi);
  const id = await song("Wonderwall");
  const other = await apiAs(testApi, "b@example.com");
  expect((await other.get(path(id))).status()).toBe(404);
  const res = await other.put(path(id), { data: { url: TAB(1) } });
  expect(res.status()).toBe(404);
});
