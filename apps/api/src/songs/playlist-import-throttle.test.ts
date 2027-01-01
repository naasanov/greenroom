import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import type { ExecutionContext } from "@nestjs/common";
import {
  PLAYLIST_IMPORT_LIMIT,
  playlistImportThrottle,
} from "./playlist-import-throttle.js";

const env = { ...process.env };
afterEach(() => {
  process.env = { ...env };
});

const request = { user: { id: "u1" }, headers: { "x-test-ip": "bucket" } };
const context = (headers: object) =>
  ({
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  }) as unknown as ExecutionContext;

test("outside fake mode each user is limited, whatever headers they send", () => {
  process.env.INTEGRATIONS_MODE = "real";
  assert.equal(playlistImportThrottle.getTracker(request), "u1");
  assert.equal(
    playlistImportThrottle.limit(context({})),
    PLAYLIST_IMPORT_LIMIT,
  );
});

test("fake mode limits only a request that names its own bucket", () => {
  process.env.INTEGRATIONS_MODE = "fake";
  process.env.NODE_ENV = "test";
  assert.equal(playlistImportThrottle.getTracker(request), "bucket");
  assert.equal(
    playlistImportThrottle.limit(context(request.headers)),
    PLAYLIST_IMPORT_LIMIT,
  );
  assert.equal(
    playlistImportThrottle.limit(context({})),
    Number.MAX_SAFE_INTEGER,
  );
});
