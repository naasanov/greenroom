import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import https from "node:https";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, test } from "node:test";
import { isTransientDriveError } from "./google-drive.errors.js";
import { RealGoogleDriveAdapter } from "./google-drive.real.js";

type Call = "metadata" | "media" | "export" | "thumbnail";
type Reply = { status: number; reason?: string };

const replies = new Map<Call, Reply>();
let mimeType = "image/jpeg";

const server = http.createServer((req, res) => {
  const url = new URL(req.url!, "http://drive.test");
  const call: Call = url.pathname.endsWith("/export")
    ? "export"
    : url.searchParams.get("alt") === "media"
      ? "media"
      : "metadata";
  const fail = replies.get(call);
  if (fail) {
    res.writeHead(fail.status, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: { errors: [{ reason: fail.reason }] } }));
    return;
  }
  res.writeHead(200, { "content-type": "application/json" });
  res.end(
    JSON.stringify({
      id: "f",
      name: "f",
      mimeType,
      size: "1",
      thumbnailLink: "https://thumbs.test/f=s220",
    }),
  );
});

// The Google client sends through https.request and the thumbnail through fetch.
const realRequest = https.request;
const realFetch = globalThis.fetch;

before(async () => {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  https.request = ((url: URL | string, options: http.RequestOptions) => {
    const { pathname, search } = new URL(url);
    return http.request(`http://127.0.0.1:${port}${pathname}${search}`, {
      ...options,
      agent: undefined,
    });
  }) as typeof https.request;
  globalThis.fetch = async () => {
    const reply = replies.get("thumbnail") ?? { status: 200 };
    return new Response(
      JSON.stringify({ error: { errors: [{ reason: reply.reason }] } }),
      { status: reply.status },
    );
  };
});

after(() => {
  https.request = realRequest;
  globalThis.fetch = realFetch;
  server.closeAllConnections();
  server.close();
});

beforeEach(() => {
  replies.clear();
  mimeType = "image/jpeg";
});

const drive = new RealGoogleDriveAdapter();
const rateLimit = { status: 403, reason: "userRateLimitExceeded" };
const forbidden = { status: 403, reason: "forbidden" };
const missing = { status: 404, reason: "notFound" };
const native = "application/vnd.google-apps.document";

for (const [call, type] of [
  ["media", "image/jpeg"],
  ["export", native],
] as const) {
  test(`${call}: a rate-limit 403 throws as transient`, async () => {
    mimeType = type;
    replies.set(call, rateLimit);
    await assert.rejects(drive.download("t", "f"), isTransientDriveError);
  });

  test(`${call}: a 404 or plain 403 is not-found`, async () => {
    mimeType = type;
    for (const reply of [missing, forbidden]) {
      replies.set(call, reply);
      assert.equal((await drive.download("t", "f")).status, "not-found");
    }
  });
}

test("a rate-limited metadata lookup throws as transient", async () => {
  replies.set("metadata", rateLimit);
  await assert.rejects(drive.download("t", "f"), isTransientDriveError);
  await assert.rejects(drive.getThumbnail("t", "f"), isTransientDriveError);
});

test("a failed thumbnail fetch carries its status", async () => {
  for (const [reply, transient] of [
    [rateLimit, true],
    [{ status: 500 }, true],
    [forbidden, false],
    [{ status: 400 }, false],
  ] as const) {
    replies.set("thumbnail", reply);
    await assert.rejects(drive.getThumbnail("t", "f"), (err) => {
      assert.equal((err as { status?: number }).status, reply.status);
      return isTransientDriveError(err) === transient;
    });
  }
  replies.set("thumbnail", missing);
  assert.equal((await drive.getThumbnail("t", "f")).status, "not-found");
});
