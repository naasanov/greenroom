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
  await assert.rejects(adapter().storefront("user-token"), {
    name: "AppleMusicTokenRejectedError",
    message: "Apple Music refused the developer token",
  });
  assert.equal(seen.length, 6);
  assert.equal(new Set(bearers(seen).slice(0, 5)).size, 1);
  assert.notEqual(bearers(seen)[5], bearers(seen)[0]);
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
