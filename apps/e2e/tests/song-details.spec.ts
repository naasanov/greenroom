import { eq } from "drizzle-orm";
import {
  USERS,
  songFetchedDetails,
  songLinks,
  songs,
  type Database,
} from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import {
  apiAs,
  cards,
  fabAction,
  openLibrary,
  sheet,
} from "./library-helpers.js";

const DAY_MS = 86_400_000;
const VIDEO = "https://www.youtube.com/watch?v=fakeVid0001";
const VIDEO2 = "https://www.youtube.com/watch?v=fakeVid0002";
const UNKNOWN_VIDEO = "https://www.youtube.com/watch?v=noSuchVid99";
const TRACK = "https://open.spotify.com/track/fakeTrack1";
const ART = "https://fake-spotify.test/art/fakeTrack1.jpg";

const daysFromNow = (days: number) => new Date(Date.now() + days * DAY_MS);

async function band(testApi: TestApi) {
  const api = await apiAs(testApi, "a@example.com");
  const created = await (
    await api.post("/bands", { data: { name: "The Foxes" } })
  ).json();
  const bandId = created.id as string;
  const base = `/bands/${bandId}/songs`;
  const add = async (data: Record<string, unknown>) => {
    const res = await api.post(base, { data });
    expect(res.status(), await res.text()).toBe(201);
    return (await res.json()).id as string;
  };
  return { api, base, bandId, add };
}

/** A song stored before provenance was recorded: it has no record. */
async function legacySong(
  db: Database,
  bandId: string,
  values: Partial<typeof songs.$inferInsert> & { title: string },
  link: { label: string; value: string },
) {
  const [row] = await db
    .insert(songs)
    .values({ bandId, ...values })
    .returning();
  await db.insert(songLinks).values({ songId: row!.id, ...link, position: 0 });
  return row!.id;
}

const stored = async (db: Database, id: string) =>
  (await db.select().from(songs).where(eq(songs.id, id)))[0]!;

const seconds = async (db: Database, id: string) =>
  (await stored(db, id)).durationSeconds;

const spotifySong = (title: string, externalId = "fakeTrack1") => ({
  title,
  artist: "The Killers",
  durationSeconds: 222,
  imageUrl: ART,
  references: [{ label: "Spotify", value: TRACK }],
  fetched: {
    provider: "spotify",
    externalId,
    fields: ["title", "artist", "durationSeconds", "imageUrl"],
  },
  force: true,
});

const renamed = {
  id: "fakeTrack1",
  title: "Mr. Brightside (Remastered)",
  artist: "Killers",
  durationMs: 230_000,
  albumArtUrl: "https://fake-spotify.test/art/new.jpg",
};

test.describe("refresh job", () => {
  test.skip(({ isMobile }) => isMobile, "API-level, desktop only");

  test("refreshes fetched details and keeps hand edits", async ({
    testApi,
    db,
  }) => {
    const { api, base, add } = await band(testApi);
    const id = await add(spotifySong("Mr. Brightside"));
    const edit = await api.patch(`${base}/${id}`, {
      data: { artist: "Our arrangement" },
    });
    expect(edit.ok()).toBe(true);

    await testApi.setSpotifyTrack(renamed);
    await testApi.setClock(daysFromNow(8));
    await testApi.refreshSongDetails();

    await expect
      .poll(() => stored(db, id))
      .toMatchObject({
        title: "Mr. Brightside (Remastered)",
        artist: "Our arrangement",
        durationSeconds: 230,
        imageUrl: "https://fake-spotify.test/art/new.jpg",
      });

    // A track that disappears leaves the song and its details.
    await testApi.setSpotifyTrack({ id: "fakeTrack1", removed: true });
    await testApi.setClock(daysFromNow(16));
    await testApi.refreshSongDetails();
    await expect
      .poll(() => stored(db, id))
      .toMatchObject({
        title: "Mr. Brightside (Remastered)",
        durationSeconds: 230,
      });
  });

  test("adopts only matching values of songs without a record", async ({
    testApi,
    db,
  }) => {
    const { bandId } = await band(testApi);
    const id = await legacySong(
      db,
      bandId,
      { title: "Mr. Brightside", artist: "Typed by hand" },
      { label: "Spotify", value: TRACK },
    );
    await testApi.refreshSongDetails();
    await testApi.setSpotifyTrack(renamed);
    await testApi.setClock(daysFromNow(8));
    await testApi.refreshSongDetails();

    await expect
      .poll(() => stored(db, id))
      .toMatchObject({
        title: "Mr. Brightside (Remastered)",
        artist: "Typed by hand",
        durationSeconds: null,
        imageUrl: null,
      });
  });

  test("a changed link stops the old details from being refreshed", async ({
    testApi,
    db,
  }) => {
    const { api, base, add } = await band(testApi);
    const id = await add(spotifySong("Mr. Brightside"));
    const res = await api.patch(`${base}/${id}`, {
      data: {
        references: [
          {
            label: "Spotify",
            value: "https://open.spotify.com/track/fakeTrack2",
          },
        ],
      },
    });
    expect(res.ok()).toBe(true);

    await testApi.setClock(daysFromNow(8));
    await testApi.refreshSongDetails();
    await expect
      .poll(() => stored(db, id))
      .toMatchObject({
        title: "Mr. Brightside",
        artist: "The Killers",
      });
    const [record] = await db
      .select()
      .from(songFetchedDetails)
      .where(eq(songFetchedDetails.songId, id));
    expect(record).toMatchObject({ externalId: "fakeTrack2", details: {} });
  });

  test("YouTube lengths are refreshed, or deleted when they cannot be", async ({
    testApi,
    db,
  }) => {
    const { bandId, add } = await band(testApi);
    const added = await add({
      title: "Fetched",
      references: [{ label: "YouTube", value: VIDEO }],
    });
    const typed = await add({
      title: "Typed",
      durationSeconds: 100,
      references: [{ label: "YouTube", value: VIDEO }],
    });
    const old = await legacySong(
      db,
      bandId,
      { title: "Older", durationSeconds: 215 },
      { label: "YouTube", value: VIDEO },
    );
    await testApi.refreshSongDetails();

    await testApi.setYoutubeVideo({
      videoId: "fakeVid0001",
      durationSeconds: 240,
    });
    await testApi.setClock(daysFromNow(8));
    await testApi.refreshSongDetails();
    await expect.poll(() => seconds(db, added)).toBe(240);
    await expect.poll(() => seconds(db, old)).toBe(240);
    await expect.poll(() => seconds(db, typed)).toBe(100);

    await testApi.setYoutubeLengthFailure(true);
    await testApi.setClock(daysFromNow(40));
    await testApi.refreshSongDetails();
    await expect.poll(() => seconds(db, added)).toBeNull();
    await expect.poll(() => seconds(db, old)).toBeNull();
    await expect.poll(() => seconds(db, typed)).toBe(100);

    await testApi.setYoutubeLengthFailure(false);
    await testApi.setClock(daysFromNow(42));
    await testApi.refreshSongDetails();
    await expect.poll(() => seconds(db, added)).toBe(240);

    // A removed video is not a failed refresh: the length stays.
    await testApi.setYoutubeVideo({ videoId: "fakeVid0001", removed: true });
    await testApi.setClock(daysFromNow(50));
    await testApi.refreshSongDetails();
    await testApi.setClock(daysFromNow(90));
    await testApi.refreshSongDetails();
    await expect.poll(() => seconds(db, added)).toBe(240);
  });

  test("a swapped link keeps the length, refreshed from its own video", async ({
    testApi,
    db,
  }) => {
    const { api, base, add } = await band(testApi);
    const id = await add({
      title: "Fetched",
      references: [{ label: "YouTube", value: VIDEO }],
    });
    const res = await api.patch(`${base}/${id}`, {
      data: { references: [{ label: "YouTube", value: VIDEO2 }] },
    });
    expect(res.ok()).toBe(true);
    await expect.poll(() => seconds(db, id)).toBe(215);

    await testApi.setYoutubeVideo({
      videoId: "fakeVid0001",
      durationSeconds: 240,
    });
    await testApi.setClock(daysFromNow(8));
    await testApi.refreshSongDetails();
    await expect.poll(() => seconds(db, id)).toBe(240);
  });

  test("a deleted length does not return once its link is removed or swapped", async ({
    testApi,
    db,
  }) => {
    const { api, base, add } = await band(testApi);
    const references = [{ label: "YouTube", value: VIDEO }];
    const removed = await add({ title: "Removed", references });
    const swapped = await add({ title: "Swapped", references });
    await testApi.setYoutubeLengthFailure(true);
    await testApi.setClock(daysFromNow(29.5));
    await testApi.refreshSongDetails();
    await expect.poll(() => seconds(db, removed)).toBeNull();

    for (const [id, next] of [
      [removed, []],
      [swapped, [{ label: "YouTube", value: UNKNOWN_VIDEO }]],
    ] as const) {
      const res = await api.patch(`${base}/${id}`, {
        data: { references: next },
      });
      expect(res.ok()).toBe(true);
    }
    await testApi.setYoutubeLengthFailure(false);
    await testApi.setClock(daysFromNow(29.9));
    await testApi.refreshSongDetails();
    await expect.poll(() => seconds(db, removed)).toBeNull();
    await expect.poll(() => seconds(db, swapped)).toBeNull();
  });

  test("backs off after a rate limit", async ({ testApi, db }) => {
    const { add } = await band(testApi);
    const first = await add(spotifySong("Mr. Brightside"));
    const second = await add(spotifySong("Mr. Brightside"));
    await testApi.setSpotifyTrack(renamed);
    await testApi.setSpotifyLookupFailure({ retryAfterSeconds: 3600 });
    await testApi.setClock(daysFromNow(8));
    await testApi.refreshSongDetails();

    await testApi.setSpotifyLookupFailure({ on: false });
    await testApi.refreshSongDetails();
    const titles = async () =>
      [
        (await stored(db, first)).title,
        (await stored(db, second)).title,
      ].filter((t) => t === renamed.title).length;
    await expect.poll(titles).toBe(0);

    // The pause ends; the song that failed waits a day before its retry.
    await testApi.setClock(daysFromNow(8.1));
    await testApi.refreshSongDetails();
    await expect.poll(titles).toBe(1);
    await testApi.setClock(daysFromNow(9.2));
    await testApi.refreshSongDetails();
    await expect.poll(titles).toBe(2);
  });
});

test("a song added from search keeps an edited title through a refresh", async ({
  page,
  testApi,
  loginAs,
  db,
}) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
  await openLibrary(page);
  await fabAction(page, "add-song");
  await sheet(page)
    .getByRole("textbox", { name: "Song link or search" })
    .fill("brightside");
  await sheet(page).getByTestId("candidate").first().click();
  await sheet(page)
    .getByTestId("candidate-preview")
    .getByRole("button", { name: "Use this song" })
    .click();
  await sheet(page)
    .getByLabel("Title", { exact: true })
    .fill("Brightside, our key");
  await sheet(page).getByRole("button", { name: "Done" }).click();
  await expect(
    cards(page).filter({ hasText: "Brightside, our key" }),
  ).toBeVisible();

  await testApi.setSpotifyTrack(renamed);
  await testApi.setClock(daysFromNow(8));
  await testApi.refreshSongDetails();

  const [row] = await db
    .select()
    .from(songs)
    .where(eq(songs.title, "Brightside, our key"));
  expect(row).toMatchObject({ artist: "Killers", durationSeconds: 230 });
});
