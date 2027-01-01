import { generateKeyPairSync } from "node:crypto";
import { afterEach, before, test } from "node:test";
import assert from "node:assert/strict";
import { HttpException, Logger } from "@nestjs/common";
import type { Database } from "@greenroom/db";
import {
  FakeAppleMusicAdapter,
  RealAppleMusicAdapter,
} from "../integrations/index.js";
import { encryptToken } from "../common/token-crypto.js";
import { AppleMusicConnectionsService } from "./apple-music-connections.service.js";

const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const ENV = {
  APPLE_MUSIC_KEY_B64: Buffer.from(
    privateKey.export({ type: "pkcs8", format: "pem" }),
  ).toString("base64"),
  APPLE_MUSIC_KEY_ID: "KEYID12345",
  APPLE_MUSIC_TEAM_ID: "TEAMID1234",
};

const realFetch = globalThis.fetch;
before(() => {
  process.env.OAUTH_TOKEN_KEY = Buffer.alloc(32, 7).toString("base64");
});
afterEach(() => {
  globalThis.fetch = realFetch;
});

/** A connections table that only records what was written to it. */
function recordingDb() {
  const writes: string[] = [];
  const db = {
    insert: () => ({
      values: () => ({
        onConflictDoUpdate: async () => void writes.push("upsert"),
      }),
    }),
    delete: () => ({ where: async () => void writes.push("delete") }),
  };
  return { writes, db: db as unknown as Database };
}

test("a developer token Apple keeps refusing is a 502 that leaves the connection alone", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  globalThis.fetch = (async () =>
    new Response("", { status: 401 })) as typeof fetch;
  const { writes, db } = recordingDb();
  const service = new AppleMusicConnectionsService(
    db,
    new RealAppleMusicAdapter(ENV, async () => {}),
  );
  await assert.rejects(service.connect("u1", "user-token"), (e) => {
    assert.ok(e instanceof HttpException);
    assert.equal(e.getStatus(), 502);
    return true;
  });
  assert.deepEqual(writes, []);
});

test("a connection saves once the storefront check gets past a 401", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  let calls = 0;
  globalThis.fetch = (async () =>
    ++calls === 1
      ? new Response("", { status: 401 })
      : Response.json({ data: [{ id: "gb" }] })) as typeof fetch;
  const { writes, db } = recordingDb();
  const service = new AppleMusicConnectionsService(
    db,
    new RealAppleMusicAdapter(ENV, async () => {}),
  );
  await service.connect("u1", "user-token");
  assert.deepEqual(writes, ["upsert"]);
});

/** A connections table holding one row, which records deletes. */
function oneRowDb(userToken: string) {
  const writes: string[] = [];
  const row = {
    userTokenEncrypted: encryptToken(userToken),
    storefront: "us",
  };
  const db = {
    select: () => ({ from: () => ({ where: async () => [row] }) }),
    delete: () => ({ where: async () => void writes.push("delete") }),
  };
  return { writes, db: db as unknown as Database };
}

async function refusal(
  stored: string,
  used: string,
  failure: "expired" | "no-subscription",
) {
  const apple = new FakeAppleMusicAdapter();
  apple.setWriteFailure(failure);
  const { writes, db } = oneRowDb(stored);
  const error = await new AppleMusicConnectionsService(db, apple).refused(
    "u1",
    used,
  );
  return { writes, body: error.getResponse() };
}

const TOKEN = "fake-music-user-ana";

test("an expired sign-in is removed and asks to connect again", async () => {
  const { writes, body } = await refusal(TOKEN, TOKEN, "expired");
  assert.partialDeepStrictEqual(body, { code: "APPLE_MUSIC_LOGIN_REQUIRED" });
  assert.deepEqual(writes, ["delete"]);
});

test("a newer sign-in survives an older one expiring", async () => {
  const { writes } = await refusal(`${TOKEN}-new`, TOKEN, "expired");
  assert.deepEqual(writes, []);
});

test("a sign-in that still reads needs a subscription and is kept", async () => {
  const { writes, body } = await refusal(TOKEN, TOKEN, "no-subscription");
  assert.partialDeepStrictEqual(body, {
    code: "APPLE_MUSIC_SUBSCRIPTION_REQUIRED",
  });
  assert.deepEqual(writes, []);
});

/** Runs the real adapter against an Apple that answers by whether a user token came. */
async function refusedByStatus(developerToken: 200 | 401) {
  globalThis.fetch = (async (_url: string, init?: RequestInit) =>
    new Headers(init?.headers).has("music-user-token") || developerToken === 401
      ? new Response("", { status: 401 })
      : Response.json({ data: [{ id: "us" }] })) as typeof fetch;
  const { writes, db } = oneRowDb(TOKEN);
  const service = new AppleMusicConnectionsService(
    db,
    new RealAppleMusicAdapter(ENV, async () => {}),
  );
  return { writes, result: service.refused("u1", TOKEN) };
}

test("a sign-in Apple answers with 401 is removed", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  const { writes, result } = await refusedByStatus(200);
  assert.partialDeepStrictEqual((await result).getResponse(), {
    code: "APPLE_MUSIC_LOGIN_REQUIRED",
  });
  assert.deepEqual(writes, ["delete"]);
});

test("a 401 for the developer token removes no sign-in", async (t) => {
  t.mock.method(Logger.prototype, "warn", () => {});
  const { writes, result } = await refusedByStatus(401);
  await assert.rejects(result, { name: "AppleMusicTokenRejectedError" });
  assert.deepEqual(writes, []);
});
