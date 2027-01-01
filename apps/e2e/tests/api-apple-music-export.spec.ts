import type { BandSeedResult } from "@greenroom/db";
import {
  BANDS,
  SONGS,
  USERS,
  appleMusicConnections,
  songs,
} from "@greenroom/db";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import { catalog, connectAppleMusic } from "./apple-music-helpers.js";
import { apiAs } from "./library-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const BAND = BANDS.nightOwls.id;
const LIBRARY = `/bands/${BAND}/songs/export/apple-music`;

let seed: BandSeedResult;
test.beforeEach(async ({ testApi }) => {
  seed = await testApi.seed("band");
});

test("export without a connection asks to connect and creates nothing", async ({
  testApi,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  const res = await api.post(LIBRARY, { data: { name: "Library" } });
  expect(res.status()).toBe(409);
  expect(await res.json()).toMatchObject({
    code: "APPLE_MUSIC_LOGIN_REQUIRED",
  });
  expect(await testApi.appleMusicCreatedPlaylists()).toEqual([]);
  await api.dispose();
});

test("one person's connection never exports for another", async ({
  testApi,
}) => {
  const ava = await apiAs(testApi, USERS.ava.email);
  await connectAppleMusic(ava);
  const ben = await apiAs(testApi, USERS.ben.email);
  const res = await ben.post(LIBRARY, { data: { name: "Library" } });
  expect(res.status()).toBe(409);
  expect(await testApi.appleMusicCreatedPlaylists()).toEqual([]);
  await ava.dispose();
  await ben.dispose();
});

test("library export makes a playlist of the songs found and lists the rest", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await connectAppleMusic(api);
  await testApi.addAppleMusicSongs(
    await catalog(db, [SONGS.harborLights.id, SONGS.redLine.id]),
  );
  // A song's own id wins over searching by its title.
  await testApi.addAppleMusicSongs([
    { id: "777", name: "Other", artistName: "Other", durationMs: null },
  ]);
  await db
    .update(songs)
    .set({ appleMusicId: "777" })
    .where(eq(songs.id, SONGS.lowTide.id));

  const res = await api.post(LIBRARY, {
    data: { name: "Night Owls library", sort: "title" },
  });
  expect(res.status()).toBe(200);
  const body = await res.json();
  expect(body).toMatchObject({
    name: "Night Owls library",
    exported: 3,
    leftOut: 0,
    playlistUrl: `https://music.apple.com/library/playlist/${body.playlistId}`,
  });
  expect(body.skipped.map((s: { title: string }) => s.title)).toEqual([
    "Jam in A",
    "Midnight Train",
    "Original One",
    "Paper Planes",
    "Skyline Drive",
  ]);
  const [playlist] = await testApi.appleMusicCreatedPlaylists();
  expect(playlist).toMatchObject({
    name: "Night Owls library",
    // Harbor Lights, Low Tide, Red Line.
    songIds: [
      `am-${SONGS.harborLights.id}`.replace(/\D/g, ""),
      "777",
      `am-${SONGS.redLine.id}`.replace(/\D/g, ""),
    ],
  });
  await api.dispose();
});

test("setlist export follows setlist order", async ({ testApi, db }) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await connectAppleMusic(api);
  const ids = [SONGS.redLine.id, SONGS.skyline.id, SONGS.harborLights.id];
  const found = await catalog(db, [SONGS.redLine.id, SONGS.harborLights.id]);
  await testApi.addAppleMusicSongs(found);
  const gig = seed.gigs.upcomingClub.id;
  const setlist = (await (
    await api.get(`/bands/${BAND}/gigs/${gig}/setlist`)
  ).json()) as { id: string };
  const path = `/bands/${BAND}/setlists/${setlist.id}`;
  expect(
    (await api.put(`${path}/items`, { data: { songIds: ids } })).ok(),
  ).toBe(true);

  const res = await api.post(`${path}/export/apple-music`, {
    data: { name: "Club setlist" },
  });
  expect(res.status()).toBe(200);
  expect((await res.json()).skipped).toEqual([
    { songId: SONGS.skyline.id, title: "Skyline Drive" },
  ]);
  const [playlist] = await testApi.appleMusicCreatedPlaylists();
  expect(playlist!.songIds).toEqual(found.map((s) => s.id));
  await api.dispose();
});

test("refused writes: no subscription keeps the sign-in, expiry removes it", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await connectAppleMusic(api);
  await testApi.addAppleMusicSongs(await catalog(db, [SONGS.redLine.id]));

  await testApi.setAppleMusicWriteFailure("no-subscription");
  const unsubscribed = await api.post(LIBRARY, { data: { name: "L" } });
  expect(unsubscribed.status()).toBe(409);
  expect(await unsubscribed.json()).toMatchObject({
    code: "APPLE_MUSIC_SUBSCRIPTION_REQUIRED",
  });
  expect(await db.select().from(appleMusicConnections)).toHaveLength(1);

  await testApi.setAppleMusicWriteFailure("tracks-error");
  const partial = await api.post(LIBRARY, { data: { name: "L" } });
  expect(partial.status()).toBe(502);
  expect(await partial.json()).toMatchObject({
    playlistId: "p.fake1",
    exported: 0,
  });

  await testApi.setAppleMusicWriteFailure("expired");
  const expired = await api.post(LIBRARY, { data: { name: "L" } });
  expect(expired.status()).toBe(409);
  expect(await expired.json()).toMatchObject({
    code: "APPLE_MUSIC_LOGIN_REQUIRED",
  });
  expect(await db.select().from(appleMusicConnections)).toHaveLength(0);
  await api.dispose();
});
