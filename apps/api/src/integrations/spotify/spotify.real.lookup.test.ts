import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { ProviderRateLimitError } from "../provider-rate-limit.js";
import { RealSpotifyAdapter } from "./spotify.real.js";

const realFetch = globalThis.fetch;
const keys = ["SPOTIFY_CLIENT_ID", "SPOTIFY_CLIENT_SECRET"] as const;
const saved = keys.map((k) => process.env[k]);
afterEach(() => {
  globalThis.fetch = realFetch;
  keys.forEach((k, i) => {
    if (saved[i] === undefined) delete process.env[k];
    else process.env[k] = saved[i];
  });
});

test("getTrack reports a persisting 429 with the provider's wait", async () => {
  for (const k of keys) process.env[k] = "test";
  globalThis.fetch = (async (url: unknown) =>
    String(url).includes("/api/token")
      ? new Response(JSON.stringify({ access_token: "t", expires_in: 3600 }))
      : new Response("", {
          status: 429,
          headers: { "retry-after": "0" },
        })) as typeof fetch;
  await assert.rejects(
    new RealSpotifyAdapter().getTrack("abc123"),
    (err) =>
      err instanceof ProviderRateLimitError && err.retryAfterSeconds === 0,
  );
});
