import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { YoutubeAddItemsError } from "./youtube.adapter.js";
import { RealYoutubeAdapter } from "./youtube.real.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const IDS = ["aaaaaaaaaaa", "bbbbbbbbbbb", "ccccccccccc", "ddddddddddd"];

const ok = (): Response => new Response("{}", { status: 200 });
const apiError = (status: number, reason: string): Response =>
  new Response(JSON.stringify({ error: { errors: [{ reason }] } }), { status });

/** Answers one step per insert; an Error step makes that fetch reject. */
function stubFetch(steps: (Response | Error)[]): { calls: number } {
  const seen = { calls: 0 };
  globalThis.fetch = (async () => {
    seen.calls += 1;
    const next = steps.shift();
    assert.ok(next, "unexpected extra fetch");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return seen;
}

const add = () => new RealYoutubeAdapter().addPlaylistItems("t", "PL1", IDS);

const returned = [
  ["quota-exceeded", apiError(403, "quotaExceeded")],
  ["quota-exceeded", apiError(403, "dailyLimitExceeded")],
  ["not-found", apiError(404, "playlistNotFound")],
  ["unauthorized", apiError(401, "authError")],
] as const;

for (const [index, [status, response]] of returned.entries()) {
  test(`returned ${status} failure ${index} lists only the saved videos`, async () => {
    // The refused second video stays out of the saved list.
    const seen = stubFetch([
      ok(),
      apiError(404, "videoNotFound"),
      ok(),
      response.clone(),
    ]);
    assert.deepEqual(await add(), { status, added: [IDS[0], IDS[2]] });
    assert.equal(seen.calls, 4);
  });
}

const thrown = [
  [
    "unexpected status",
    () => new Response("{}", { status: 500 }),
    /playlistItems\.insert failed \(500\)/,
  ],
  [
    "timeout",
    () => new DOMException("The operation timed out", "TimeoutError"),
    /timed out/,
  ],
  ["network error", () => new TypeError("fetch failed"), /fetch failed/],
] as const;

for (const [name, step, message] of thrown) {
  test(`a thrown ${name} carries the saved videos`, async () => {
    const seen = stubFetch([ok(), step()]);
    await assert.rejects(add(), (err) => {
      assert.ok(err instanceof YoutubeAddItemsError);
      assert.deepEqual(err.added, [IDS[0]]);
      assert.match(err.message, message);
      return true;
    });
    assert.equal(seen.calls, 2);
  });
}

test("a failure on the first insert reports nothing saved", async () => {
  stubFetch([new TypeError("fetch failed")]);
  await assert.rejects(add(), (err) => {
    assert.ok(err instanceof YoutubeAddItemsError);
    assert.deepEqual(err.added, []);
    return true;
  });
});
