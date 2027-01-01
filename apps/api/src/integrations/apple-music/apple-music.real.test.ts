import { generateKeyPairSync } from "node:crypto";
import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { Logger } from "@nestjs/common";
import { RealAppleMusicAdapter } from "./apple-music.real.js";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const ENV = {
  APPLE_MUSIC_KEY_B64: Buffer.from(
    privateKey.export({ type: "pkcs8", format: "pem" }),
  ).toString("base64"),
  APPLE_MUSIC_KEY_ID: "KEYID12345",
  APPLE_MUSIC_TEAM_ID: "TEAMID1234",
};

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** Answers with each status in turn, repeating the last one. */
function stubFetch(
  ...responses: (() => Response)[]
): { url: string; headers: Headers }[] {
  const seen: { url: string; headers: Headers }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    seen.push({ url, headers: new Headers(init?.headers) });
    return responses[Math.min(seen.length, responses.length) - 1]!();
  }) as typeof fetch;
  return seen;
}

const noWait = async () => {};
const adapter = () => new RealAppleMusicAdapter(ENV, noWait);
const refused = () => new Response("user-token", { status: 401 });
const storefrontGb = () => Response.json({ data: [{ id: "gb" }] });
const bearers = (seen: { headers: Headers }[]) =>
  seen.map((s) => s.headers.get("authorization"));

test("reads the storefront with both tokens", async () => {
  const seen = stubFetch(storefrontGb);
  const result = await adapter().storefront("user-token");
  assert.deepEqual(result, { status: "ok", storefront: "gb" });
  assert.equal(seen[0]!.url, "https://api.music.apple.com/v1/me/storefront");
  assert.equal(seen[0]!.headers.get("music-user-token"), "user-token");
  assert.match(bearers(seen)[0]!, /^Bearer [\w.-]+$/);
});

test("403 is a refused user token, without a retry", async () => {
  const seen = stubFetch(() => new Response("", { status: 403 }));
  assert.deepEqual(await adapter().storefront("user-token"), {
    status: "unauthorized",
  });
  assert.equal(seen.length, 1);
});

test("a 401 is retried with the same developer token, and only a count is logged", async (t) => {
  const warn = t.mock.method(Logger.prototype, "warn", () => {});
  const seen = stubFetch(refused, storefrontGb);
  const result = await adapter().storefront("user-token");
  assert.deepEqual(result, { status: "ok", storefront: "gb" });
  assert.equal(seen.length, 2);
  assert.equal(new Set(bearers(seen)).size, 1);
  assert.deepEqual(
    warn.mock.calls.map((c) => c.arguments[0]),
    ["Apple Music answered 401 1 time(s), then succeeded (1 since start)"],
  );
});

test("401 every time re-signs once, then gives up", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  // Signatures differ each time, so a re-signed token is a new string.
  const seen = stubFetch(refused);
  await assert.rejects(adapter().searchSongs("gb", "a"), {
    name: "AppleMusicTokenRejectedError",
    message: "Apple Music refused the developer token",
  });
  assert.equal(seen.length, 6);
  assert.equal(new Set(bearers(seen).slice(0, 5)).size, 1);
  assert.notEqual(bearers(seen)[5], bearers(seen)[0]);
});

/** Refuses every call carrying a user token, and accepts the developer token. */
const expiredUser = (): { url: string; headers: Headers }[] => {
  const seen: { url: string; headers: Headers }[] = [];
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    seen.push({ url, headers });
    return headers.has("music-user-token") ? refused() : storefrontGb();
  }) as typeof fetch;
  return seen;
};

test("a 401 that only a user token gets is a refused sign-in", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  const seen = expiredUser();
  assert.deepEqual(await adapter().storefront("user-token"), {
    status: "unauthorized",
  });
  assert.equal(seen.length, 7);
  assert.equal(seen[6]!.url, "https://api.music.apple.com/v1/storefronts/us");
  assert.equal(seen[6]!.headers.get("music-user-token"), null);
});

test("every user-token call reports that 401 as unauthorized", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  expiredUser();
  const apple = adapter();
  const calls = [
    apple.libraryPlaylists("user-token"),
    apple.libraryPlaylist("user-token", "gb", "p.a"),
    apple.libraryPlaylistSummary("user-token", "gb", "p.a"),
    apple.createPlaylist("user-token", { name: "Set", description: "d" }),
    apple.addTracks("user-token", "p.a", ["1"]),
  ];
  for (const result of await Promise.all(calls))
    assert.deepEqual(result, { status: "unauthorized" });
});

test("a refused developer token never reads as a refused sign-in", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  const seen = stubFetch(refused);
  await assert.rejects(adapter().storefront("user-token"), {
    name: "AppleMusicTokenRejectedError",
  });
  assert.equal(seen.length, 12);
});

test("a developer check that errors leaves the sign-in alone", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  globalThis.fetch = (async (_url: string, init?: RequestInit) =>
    new Headers(init?.headers).has("music-user-token")
      ? refused()
      : new Response("", { status: 403 })) as typeof fetch;
  await assert.rejects(adapter().storefront("user-token"), {
    name: "AppleMusicTokenRejectedError",
  });
});

test("a network error is not treated as a refusal", async () => {
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    throw new Error("socket hang up");
  }) as typeof fetch;
  await assert.rejects(adapter().storefront("user-token"), /socket hang up/);
  assert.equal(calls, 1);
});

test("unconfigured: one warning without values, and no token", (t) => {
  const warn = t.mock.method(Logger.prototype, "warn", () => {});
  const adapter = new RealAppleMusicAdapter({
    ...ENV,
    APPLE_MUSIC_KEY_B64: "c2VjcmV0LXZhbHVl",
  });
  assert.equal(adapter.configured(), false);
  assert.equal(adapter.browserToken("https://app.example"), null);
  assert.equal(warn.mock.callCount(), 1);
  const message = String(warn.mock.calls[0]!.arguments[0]);
  for (const value of ["c2VjcmV0", "KEYID12345", "TEAMID1234"]) {
    assert.equal(message.includes(value), false);
  }
});

test("a playlist create refused once with 401 creates one playlist", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  const seen = stubFetch(refused, () =>
    Response.json({ data: [{ id: "p.abc" }] }, { status: 201 }),
  );
  const result = await adapter().createPlaylist("user-token", {
    name: "Set",
    description: "d",
  });
  assert.deepEqual(result, {
    status: "ok",
    playlist: {
      id: "p.abc",
      name: "Set",
      url: "https://music.apple.com/library/playlist/p.abc",
    },
  });
  assert.equal(seen.length, 2);
});

test("a write is not repeated after a server error", async () => {
  const seen = stubFetch(() => new Response("", { status: 500 }));
  await assert.rejects(
    adapter().addTracks("user-token", "p.abc", ["1"]),
    /status 500/,
  );
  assert.equal(seen.length, 1);
});

test("catalog calls send no user token and drop unusable entries", async () => {
  const seen = stubFetch(() =>
    Response.json({
      results: {
        songs: {
          data: [
            { id: "1", attributes: { name: "A", artistName: "B" } },
            { id: "2", attributes: { name: "A" } },
          ],
        },
      },
    }),
  );
  assert.deepEqual(await adapter().searchSongs("gb", "a b"), [
    { id: "1", name: "A", artistName: "B", durationMs: null },
  ]);
  assert.match(seen[0]!.url, /\/catalog\/gb\/search\?types=songs&limit=10/);
  assert.equal(seen[0]!.headers.get("music-user-token"), null);
});

const art = {
  url: "https://is1-ssl.mzstatic.com/image/thumb/a.jpg/{w}x{h}bb.jpg",
};
const librarySong = (attributes: object, catalog?: object) => ({
  id: "i.1",
  type: "library-songs",
  attributes: { name: "Song", artistName: "Band", ...attributes },
  ...(catalog ? { relationships: { catalog: { data: [catalog] } } } : {}),
});
const named = (name: string) => () =>
  Response.json({ data: [{ attributes: { name } }] });

test("a library playlist reads every page with its catalog songs", async () => {
  const seen = stubFetch(
    named("Mine"),
    () =>
      Response.json({
        data: [
          librarySong(
            { durationInMillis: 200_000 },
            {
              id: "11",
              type: "songs",
              attributes: {
                url: "https://music.apple.com/gb/album/x/9?i=11",
                artwork: art,
              },
            },
          ),
          librarySong({ playParams: { catalogId: "22" }, artwork: art }),
        ],
        next: "/v1/me/library/playlists/p.a/tracks?offset=100",
      }),
    () =>
      Response.json({
        data: [
          librarySong({ name: "Upload", artwork: art }),
          { id: "v.1", type: "library-music-videos", attributes: {} },
        ],
      }),
  );
  const result = await adapter().libraryPlaylist("user-token", "gb", "p.a");
  assert.deepEqual(result, {
    status: "ok",
    name: "Mine",
    tracks: [
      {
        catalogId: "11",
        name: "Song",
        artistName: "Band",
        durationMs: 200_000,
        artworkUrl:
          "https://is1-ssl.mzstatic.com/image/thumb/a.jpg/600x600bb.jpg",
        url: "https://music.apple.com/gb/album/x/9?i=11",
      },
      {
        catalogId: "22",
        name: "Song",
        artistName: "Band",
        durationMs: null,
        artworkUrl:
          "https://is1-ssl.mzstatic.com/image/thumb/a.jpg/600x600bb.jpg",
        url: "https://music.apple.com/gb/song/22",
      },
      {
        catalogId: null,
        name: "Upload",
        artistName: "Band",
        durationMs: null,
        artworkUrl: null,
        url: null,
      },
    ],
  });
  assert.match(seen[1]!.url, /\/tracks\?include=catalog&limit=100$/);
  assert.match(seen[2]!.url, /include=catalog&limit=100&offset=100$/);
  assert.equal(seen[2]!.headers.get("music-user-token"), "user-token");
});

test("a library playlist without songs is empty, and a missing one is not found", async () => {
  const gone = () => new Response("", { status: 404 });
  stubFetch(named("Empty"), gone);
  assert.deepEqual(await adapter().libraryPlaylist("user-token", "gb", "p.a"), {
    status: "ok",
    name: "Empty",
    tracks: [],
  });
  stubFetch(gone);
  assert.deepEqual(await adapter().libraryPlaylist("user-token", "gb", "p.a"), {
    status: "not-found",
  });
});

test("a failed later page fails the read instead of cutting the list short", async () => {
  stubFetch(
    named("Long"),
    () => Response.json({ data: [], next: "/x?offset=100" }),
    () => new Response("", { status: 404 }),
  );
  await assert.rejects(
    adapter().libraryPlaylist("user-token", "gb", "p.a"),
    /status 404/,
  );
});

test("a catalog playlist is read without a user token", async () => {
  const seen = stubFetch(named("Hits"), () =>
    Response.json({
      data: [
        {
          id: "33",
          type: "songs",
          attributes: { name: "A", artistName: "B", artwork: art },
        },
      ],
    }),
  );
  const result = await adapter().catalogPlaylist("us", "pl.u-1");
  assert.partialDeepStrictEqual(result, {
    status: "ok",
    name: "Hits",
    tracks: [{ catalogId: "33", url: "https://music.apple.com/us/song/33" }],
  });
  assert.match(seen[0]!.url, /\/v1\/catalog\/us\/playlists\/pl\.u-1$/);
  assert.deepEqual(
    seen.map((s) => s.headers.get("music-user-token")),
    [null, null],
  );
});

const songs = (count: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: String(i + 1),
    type: "songs",
    attributes: { name: "A", artistName: "B" },
  }));

test("a summary counts a single page of songs without the music videos", async () => {
  const seen = stubFetch(named("Mine"), () =>
    Response.json({
      data: [
        librarySong({}),
        librarySong({}),
        { id: "v.1", type: "library-music-videos", attributes: {} },
      ],
    }),
  );
  assert.deepEqual(
    await adapter().libraryPlaylistSummary("user-token", "gb", "p.a"),
    { status: "ok", name: "Mine", trackCount: 2 },
  );
  assert.equal(seen.length, 2);
  assert.match(seen[1]!.url, /\/tracks\?limit=100$/);
});

test("a summary of a long playlist reads one page and takes Apple's total", async () => {
  for (const [meta, trackCount] of [
    [{ total: 450 }, 450],
    [undefined, null],
    [{ total: "450" }, null],
  ] as const) {
    const seen = stubFetch(named("Long"), () =>
      Response.json({ data: songs(100), next: "/x?offset=100", meta }),
    );
    assert.deepEqual(await adapter().catalogPlaylistSummary("us", "pl.a"), {
      status: "ok",
      name: "Long",
      trackCount,
    });
    assert.equal(seen.length, 2);
  }
});

test("a summary of an empty or missing playlist", async () => {
  const gone = () => new Response("", { status: 404 });
  stubFetch(named("Empty"), gone);
  assert.deepEqual(await adapter().catalogPlaylistSummary("us", "pl.a"), {
    status: "ok",
    name: "Empty",
    trackCount: 0,
  });
  stubFetch(gone);
  assert.deepEqual(await adapter().catalogPlaylistSummary("us", "pl.a"), {
    status: "not-found",
  });
});

test("one deadline covers every page of a playlist read", async () => {
  let pages = 0;
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    init?.signal?.throwIfAborted();
    if (!url.includes("/tracks")) return named("Endless")();
    pages += 1;
    return Response.json({ data: [], next: `/x?offset=${pages * 100}` });
  }) as typeof fetch;
  const apple = new RealAppleMusicAdapter(ENV, noWait, {
    lookupMs: 100,
    fullReadMs: 100,
  });
  await assert.rejects(apple.catalogPlaylist("us", "pl.a"), {
    name: "TimeoutError",
  });
  assert.ok(pages > 1 && pages < 20, `read ${pages} pages`);
});
