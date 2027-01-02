import { afterEach, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { ProviderRateLimitError } from "../provider-rate-limit.js";
import { RealYoutubeAdapter } from "./youtube.real.js";

const realFetch = globalThis.fetch;
const realKey = process.env.YOUTUBE_API_KEY;
beforeEach(() => {
  process.env.YOUTUBE_API_KEY = "test-key";
});
afterEach(() => {
  globalThis.fetch = realFetch;
  if (realKey === undefined) delete process.env.YOUTUBE_API_KEY;
  else process.env.YOUTUBE_API_KEY = realKey;
});

function stubFetch(status: number, body: unknown): string[] {
  const urls: string[] = [];
  globalThis.fetch = (async (url: unknown) => {
    urls.push(String(url));
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  return urls;
}

test("getVideoLengths reads many ids in one call and omits unlisted ones", async () => {
  const urls = stubFetch(200, {
    items: [
      { id: "aaaaaaaaaaa", contentDetails: { duration: "PT3M35S" } },
      { id: "bbbbbbbbbbb", contentDetails: {} },
    ],
  });
  const res = await new RealYoutubeAdapter().getVideoLengths([
    "aaaaaaaaaaa",
    "bbbbbbbbbbb",
    "ccccccccccc",
  ]);
  assert.deepEqual(
    [...res],
    [
      ["aaaaaaaaaaa", 215],
      ["bbbbbbbbbbb", null],
    ],
  );
  assert.equal(urls.length, 1);
});

test("getVideoLengths reports quota exhaustion as a rate limit", async () => {
  stubFetch(403, { error: { errors: [{ reason: "quotaExceeded" }] } });
  await assert.rejects(
    new RealYoutubeAdapter().getVideoLengths(["aaaaaaaaaaa"]),
    (err) =>
      err instanceof ProviderRateLimitError && err.retryAfterSeconds === 21_600,
  );
});

test("getVideoLengths throws rather than reporting videos gone", async () => {
  stubFetch(200, {});
  await assert.rejects(
    new RealYoutubeAdapter().getVideoLengths(["aaaaaaaaaaa"]),
  );
});
