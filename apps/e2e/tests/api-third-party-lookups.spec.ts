import { bands } from "@greenroom/db";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import { apiAs } from "./library-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

const UG_TAB = "https://tabs.ultimate-guitar.com/tab/fake/wonderwall-chords-3";
const SPOTIFY = "https://open.spotify.com/track/flagged";
const YOUTUBE = "https://www.youtube.com/watch?v=flagged";
const PASTED = "https://www.songsterr.com/a/wsa/our-own-bass-tab-s99";

test("a band with the flag off gets no third-party request; others still do", async ({
  testApi,
  db,
}) => {
  const api = await apiAs(testApi, "a@example.com");
  const newBand = async (name: string) => {
    const band = await (await api.post("/bands", { data: { name } })).json();
    const base = `/bands/${band.id}`;
    const song = async (title: string) => {
      const res = await api.post(`${base}/songs`, {
        data: { title, artist: "Fake Band" },
      });
      expect(res.status(), await res.text()).toBe(201);
      return (await res.json()).id as string;
    };
    return { id: band.id as string, base, chords: `${base}/chords`, song };
  };
  const off = await newBand("The Foxes");
  const on = await newBand("The Owls");
  const suggest = async (chords: string, title: string) => {
    const res = await api.post(`${chords}/suggest`, {
      data: { title, artist: "Fake Band" },
    });
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
  };
  const references = async (base: string, sourceUrl: string) => {
    const res = await api.post(`${base}/songs/suggest-references`, {
      data: { sourceUrl },
    });
    expect(res.status(), await res.text()).toBe(200);
    return res.json();
  };

  // A sheet and cached answers from before the flag goes off.
  const imported = await off.song("Wonderwall");
  const sheetUrl = `${off.chords}/songs/${imported}`;
  const first = await api.post(`${sheetUrl}/import`, {
    data: { url: UG_TAB },
  });
  expect(first.status(), await first.text()).toBe(200);
  expect((await suggest(off.chords, "Wonderwall")).match).toBeTruthy();
  await testApi.seedMusicLink(SPOTIFY, {
    youtubeMusic: "https://music.youtube.com/watch?v=flagged",
  });
  await testApi.seedMusicLink(YOUTUBE, {
    spotify: "https://open.spotify.com/track/fromYoutube",
  });
  expect((await references(off.base, SPOTIFY)).providerLinks).not.toEqual({});

  await db
    .update(bands)
    .set({ thirdPartyLookups: false })
    .where(eq(bands.id, off.id));
  const ugBefore = await testApi.ugCalls();
  const musiclinkBefore = (await testApi.suggestionCalls()).musiclink;

  expect(await (await api.get(off.chords)).json()).toEqual({
    enabled: true,
    canImport: false,
    songIds: [imported],
  });
  const none = { match: null, versions: [] };
  // e2e-snapshot-read: one direct API answer
  expect(await suggest(off.chords, "Wonderwall")).toEqual(none);
  // e2e-snapshot-read: one direct API answer
  expect(await suggest(off.chords, "Yellow")).toEqual(none);
  const refresh = await api.post(`${sheetUrl}/import`, {
    data: { url: UG_TAB },
  });
  expect(refresh.status()).toBe(502);
  expect((await refresh.json()).code).toBe("UG_IMPORT_FAILED");
  const kept = await api.post(`${sheetUrl}/import`, {
    data: { url: UG_TAB, createOnly: true },
  });
  expect(kept.status()).toBe(200);
  const bare = await off.song("Yellow");
  const fresh = await api.post(`${off.chords}/songs/${bare}/import`, {
    data: { url: UG_TAB, createOnly: true },
  });
  expect(fresh.status()).toBe(502);
  expect(await testApi.ugCalls()).toEqual(ugBefore);

  // Saved and hand-written sheets work fully.
  expect((await api.get(sheetUrl)).status()).toBe(200);
  const edited = await api.put(sheetUrl, { data: { text: "C G\nHello" } });
  expect(edited.status()).toBe(200);
  const moved = await api.put(`${sheetUrl}/band-transpose`, {
    data: { semitones: 2 },
  });
  expect((await moved.json()).bandTranspose).toBe(2);
  const written = await api.put(`${off.chords}/songs/${bare}`, {
    data: { text: "Am F\nOur own" },
  });
  expect((await written.json()).source).toBe("manual");

  const tabs = `${off.base}/songs/${bare}/songsterr`;
  expect(await (await api.get(tabs)).json()).toEqual({
    enabled: false,
    current: null,
    custom: false,
  });
  expect(await (await api.get(`${tabs}/versions`)).json()).toEqual({
    versions: [],
  });
  const picked = await api.put(tabs, { data: { url: PASTED } });
  expect(await picked.json()).toMatchObject({
    enabled: false,
    current: { url: PASTED },
  });
  expect(await testApi.songsterrCalls()).toEqual({
    searches: [],
    refreshes: 0,
  });

  await testApi.clearSuggestionMemory();
  // e2e-snapshot-read: one direct API answer
  expect(await references(off.base, SPOTIFY)).toEqual({
    suggestions: [],
    providerLinks: {},
  });
  await references(off.base, "https://open.spotify.com/track/unseen");
  expect((await testApi.suggestionCalls()).musiclink).toEqual(musiclinkBefore);
  expect((await references(off.base, YOUTUBE)).providerLinks).not.toEqual({});
  expect((await testApi.suggestionCalls()).musiclink).toHaveLength(
    musiclinkBefore.length + 1,
  );

  // The flag belongs to the band, and no band response or settings patch reaches it.
  expect((await suggest(on.chords, "Wonderwall")).match).toBeTruthy();
  const other = await on.song("Wonderwall");
  const link = await api.get(`${on.base}/songs/${other}/songsterr`);
  expect((await link.json()).enabled).toBe(true);
  expect((await references(on.base, SPOTIFY)).providerLinks).not.toEqual({});
  await api.patch(off.base, {
    data: { name: "The Foxes", thirdPartyLookups: true },
  });
  expect(await (await api.get(off.base)).text()).not.toMatch(/third.?party/i);
  const [row] = await db
    .select({ allowed: bands.thirdPartyLookups })
    .from(bands)
    .where(eq(bands.id, off.id));
  expect(row!.allowed).toBe(false);
});
