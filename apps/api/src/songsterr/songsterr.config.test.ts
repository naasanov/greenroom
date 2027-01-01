import { test } from "node:test";
import assert from "node:assert/strict";
import {
  isSongsterrTokenEndpoint,
  songsterrConfig,
} from "./songsterr.config.js";

const full = {
  SONGSTERR_REFRESH_TOKEN: "r",
  SONGSTERR_CLIENT_ID: "c",
  SONGSTERR_TOKEN_ENDPOINT: "https://www.songsterr.com/auth/token",
};

test("needs all three settings", () => {
  assert.equal(songsterrConfig({}), null);
  assert.ok(songsterrConfig(full));
  for (const name of Object.keys(full)) {
    assert.equal(songsterrConfig({ ...full, [name]: "" }), null, name);
  }
});

test("the token endpoint must be https on songsterr.com", () => {
  assert.ok(isSongsterrTokenEndpoint("https://songsterr.com/token"));
  for (const bad of [
    "http://www.songsterr.com/token",
    "https://songsterr.com.evil.example/token",
    "https://evilsongsterr.com/token",
    "https://a@www.songsterr.com/token",
    "https://www.songsterr.com:8443/token",
    "nonsense",
  ]) {
    assert.equal(isSongsterrTokenEndpoint(bad), false, bad);
  }
});
