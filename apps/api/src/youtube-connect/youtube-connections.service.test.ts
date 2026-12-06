import { before, test } from "node:test";
import assert from "node:assert/strict";
import { HttpException } from "@nestjs/common";
import type { Database } from "@greenroom/db";
import { YOUTUBE_SCOPE } from "@greenroom/shared";
import { decryptToken, encryptToken } from "../common/token-crypto.js";
import {
  FakeGoogleOAuthAdapter,
  FakeYoutubeAdapter,
} from "../integrations/index.js";
import { YoutubeExportService } from "../songs/youtube-export.service.js";
import { YoutubeConnectionsService } from "./youtube-connections.service.js";

before(() => {
  process.env.OAUTH_TOKEN_KEY = Buffer.alloc(32, 7).toString("base64");
});

const SONGS = ["aaaaaaaaaaa", "bbbbbbbbbbb"].map((v, i) => ({
  id: `s${i}`,
  title: `Song ${i}`,
  youtubeUrl: `https://youtu.be/${v}`,
  youtubeMusicUrl: null,
}));

type Row = Record<string, unknown> & { accessTokenEncrypted: string };

/** A one-row stand-in for the oauth_connections table; the where clauses are ignored. */
function fakeDb(initial: Row) {
  const state: { row: Row | undefined } = { row: initial };
  const db = {
    select: () => ({
      from: () => ({ where: async () => (state.row ? [state.row] : []) }),
    }),
    update: () => ({
      set: (values: Partial<Row>) => ({
        where: async () => void Object.assign(state.row ?? {}, values),
      }),
    }),
    delete: () => ({ where: async () => void (state.row = undefined) }),
  };
  return { state, db: db as unknown as Database };
}

/** A connection whose stored access token is fresh, so only a forced refresh reaches Google. */
async function connected() {
  const google = new FakeGoogleOAuthAdapter();
  const code = google.issueCode({ email: "a@example.com" });
  const res = await google.exchangeCode({ code, redirectUri: "x" });
  if (res.status !== "ok") throw new Error("unexpected exchange failure");
  const { state, db } = fakeDb({
    id: "c1",
    scopes: ["openid", YOUTUBE_SCOPE],
    refreshTokenEncrypted: encryptToken(res.tokens.refreshToken!),
    accessTokenEncrypted: encryptToken(res.tokens.accessToken),
    accessTokenExpiresAt: new Date(Date.now() + 3_600_000),
  });
  const connections = new YoutubeConnectionsService(db, google);
  const youtube = new FakeYoutubeAdapter();
  youtube.setItemFailure({ after: 1, failure: "unauthorized" });
  const service = new YoutubeExportService(youtube, connections);
  return {
    google,
    state,
    connections,
    service,
    youtube,
    token: res.tokens.accessToken,
  };
}

const exportError = async (service: YoutubeExportService) => {
  try {
    await service.exportSongs("u1", "Mix", SONGS);
  } catch (e) {
    return e as HttpException;
  }
  throw new Error("export unexpectedly succeeded");
};

test("a 401 with a refreshable grant keeps the connection and answers a retryable 409", async () => {
  const { state, service, token } = await connected();
  const err = await exportError(service);
  assert.equal(err.getStatus(), 409);
  assert.equal((err.getResponse() as { exported: number }).exported, 1);
  assert.ok(state.row);
  assert.notEqual(decryptToken(state.row.accessTokenEncrypted), token);
});

test("a 401 whose refresh reports invalid-grant removes the connection", async () => {
  const { google, state, service } = await connected();
  google.revokeAllRefreshTokens();
  const err = await exportError(service);
  assert.equal(err.getStatus(), 409);
  assert.equal(state.row, undefined);
});

test("a refresh that errors keeps the connection", async () => {
  const { google, state, connections } = await connected();
  google.refreshAccessToken = async () => {
    throw new Error("network down");
  };
  await connections.confirmRevoked("u1");
  assert.ok(state.row);
});

test("dropInsufficientScope removes the connection only for the token that failed", async () => {
  const { state, connections, token } = await connected();
  await connections.dropInsufficientScope("u1", "fake-access-other");
  assert.ok(state.row);
  await connections.dropInsufficientScope("u1", token);
  assert.equal(state.row, undefined);
});
