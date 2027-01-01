import { test } from "node:test";
import assert from "node:assert/strict";
import { appleMusicSongRef } from "./apple-music-link.js";

test("reads the store and song id from song links", () => {
  assert.deepEqual(
    appleMusicSongRef("https://music.apple.com/gb/album/x/9?i=12"),
    { storefront: "gb", songId: "12" },
  );
  assert.deepEqual(appleMusicSongRef("https://music.apple.com/us/song/x/34/"), {
    storefront: "us",
    songId: "34",
  });
});

test("ignores albums, playlists and other hosts", () => {
  for (const url of [
    "https://music.apple.com/us/album/x/9",
    "https://music.apple.com/us/playlist/x/pl.abc",
    "https://example.com/us/song/x/34",
    "not a link",
    "",
  ]) {
    assert.equal(appleMusicSongRef(url), null, url);
  }
});
