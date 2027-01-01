import { test } from "node:test";
import assert from "node:assert/strict";
import {
  appleMusicPlaylistRef,
  appleMusicSongRef,
} from "./apple-music-link.js";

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

test("reads library and catalog playlist links", () => {
  assert.deepEqual(
    appleMusicPlaylistRef("https://music.apple.com/library/playlist/p.Ab1"),
    { kind: "library", playlistId: "p.Ab1" },
  );
  assert.deepEqual(
    appleMusicPlaylistRef(
      "https://music.apple.com/gb/library/playlist/p.Ab1?l=en",
    ),
    { kind: "library", playlistId: "p.Ab1" },
  );
  for (const [url, id] of [
    ["https://music.apple.com/us/playlist/my-set/pl.u-AbC9", "pl.u-AbC9"],
    ["https://music.apple.com/us/playlist/pl.f4d1/", "pl.f4d1"],
  ]) {
    assert.deepEqual(appleMusicPlaylistRef(url), {
      kind: "catalog",
      storefront: "us",
      playlistId: id,
    });
  }
});

test("ignores songs, albums and other hosts as playlists", () => {
  for (const url of [
    "https://music.apple.com/us/album/x/9?i=12",
    "https://music.apple.com/us/playlist/x/p.Ab1",
    "https://music.apple.com/library/playlist/pl.abc",
    "https://music.apple.com/playlist/x/pl.abc",
    "http://music.apple.com/us/playlist/x/pl.abc",
    "https://example.com/us/playlist/x/pl.abc",
    "https://music.apple.com/us/playlist/x/pl.a%2F..",
    "",
  ]) {
    assert.equal(appleMusicPlaylistRef(url), null, url);
  }
});

test("takes a playlist link pasted without https", () => {
  assert.deepEqual(
    appleMusicPlaylistRef(" music.apple.com/us/playlist/x/pl.abc "),
    { kind: "catalog", storefront: "us", playlistId: "pl.abc" },
  );
  assert.deepEqual(
    appleMusicPlaylistRef("Music.Apple.com/library/playlist/p.Ab1"),
    { kind: "library", playlistId: "p.Ab1" },
  );
  for (const url of [
    "music.apple.com.example.com/us/playlist/x/pl.abc",
    "example.com/music.apple.com/us/playlist/x/pl.abc",
    "music.apple.com@example.com/us/playlist/x/pl.abc",
  ]) {
    assert.equal(appleMusicPlaylistRef(url), null, url);
  }
});
