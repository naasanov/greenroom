import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import {
  SongsterrInvalidGrantError,
  SongsterrRefusedError,
  SongsterrUnauthorizedError,
  SongsterrUnavailableError,
} from "./songsterr.adapter.js";
import { RealSongsterrAdapter } from "./songsterr.real.js";

const realFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = realFetch;
});

const LINE =
  '- "Song" by Band: song_id 5, Electric Bass (pick) https://www.songsterr.com/a/wsa/s-tab-s5';

interface Sent {
  url: string;
  headers: Record<string, string>;
  body: string;
}

function stubFetch(responses: Response[]): Sent[] {
  const sent: Sent[] = [];
  globalThis.fetch = (async (url: unknown, init?: RequestInit) => {
    sent.push({
      url: String(url),
      headers: init?.headers as Record<string, string>,
      body: String(init?.body),
    });
    const next = responses.shift();
    assert.ok(next, "unexpected extra fetch");
    return next;
  }) as typeof fetch;
  return sent;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const sse = (body: unknown) =>
  new Response(`event: message\ndata: ${JSON.stringify(body)}\n\n`, {
    headers: { "content-type": "text/event-stream" },
  });

const init = () =>
  json({ jsonrpc: "2.0", id: 1, result: { protocolVersion: "2025-03-26" } });
const ack = () => new Response(null, { status: 202 });
const tool = (text: string, isError = false) => ({
  jsonrpc: "2.0",
  id: 2,
  result: { content: [{ type: "text", text }], isError },
});

const search = () => new RealSongsterrAdapter().search("access", "song band");

for (const [name, wrap] of [
  ["JSON", json],
  ["SSE", sse],
] as const) {
  test(`searches over ${name} replies without a session id`, async () => {
    const sent = stubFetch([init(), ack(), wrap(tool(LINE))]);
    const results = await search();
    assert.equal(results[0]!.songId, 5);
    assert.deepEqual(
      sent.map((s) => JSON.parse(s.body).method),
      ["initialize", "notifications/initialized", "tools/call"],
    );
    assert.equal(sent[2]!.headers["mcp-session-id"], undefined);
    assert.equal(JSON.parse(sent[2]!.body).params.name, "search_songs");
  });
}

test("a reply without result lines is an empty result", async () => {
  stubFetch([init(), ack(), json(tool("No songs found."))]);
  assert.deepEqual(await search(), []);
});

test("unreadable result lines are a failure, not empty", async () => {
  stubFetch([init(), ack(), json(tool("1) Song song_id 5"))]);
  await assert.rejects(search(), SongsterrUnavailableError);
});

test("isError, a limit notice and 429 are refusals", async () => {
  stubFetch([init(), ack(), json(tool("Try later", true))]);
  await assert.rejects(search(), SongsterrRefusedError);
  stubFetch([init(), ack(), json(tool("You reached the daily limit."))]);
  await assert.rejects(search(), SongsterrRefusedError);
  stubFetch([
    new Response("slow down", {
      status: 429,
      headers: { "retry-after": "90" },
    }),
  ]);
  await assert.rejects(
    search(),
    (e: unknown) =>
      e instanceof SongsterrRefusedError && e.retryAfterSeconds === 90,
  );
});

test("401 and 500 are told apart", async () => {
  stubFetch([new Response(null, { status: 401 })]);
  await assert.rejects(search(), SongsterrUnauthorizedError);
  stubFetch([new Response(null, { status: 500 })]);
  await assert.rejects(search(), SongsterrUnavailableError);
});

const refresh = () =>
  new RealSongsterrAdapter().refresh({
    tokenEndpoint: "https://www.songsterr.com/auth/token",
    clientId: "client",
    refreshToken: "old",
  });

test("refresh returns the rotated token", async () => {
  const sent = stubFetch([
    json({ access_token: "a", refresh_token: "new", expires_in: 100 }),
  ]);
  assert.deepEqual(await refresh(), {
    accessToken: "a",
    refreshToken: "new",
    expiresInSeconds: 100,
  });
  const form = new URLSearchParams(sent[0]!.body);
  assert.equal(form.get("grant_type"), "refresh_token");
  assert.equal(form.get("refresh_token"), "old");
});

test("only invalid_grant ends the sign-in", async () => {
  stubFetch([json({ error: "invalid_grant" }, 400)]);
  await assert.rejects(refresh(), SongsterrInvalidGrantError);
  stubFetch([json({ error: "temporarily_unavailable" }, 503)]);
  await assert.rejects(refresh(), SongsterrUnavailableError);
});
