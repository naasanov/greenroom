import assert from "node:assert/strict";
import { test } from "node:test";
import { songSource, type SourcedSong } from "./song-source";

const song = (patch: Partial<SourcedSong>): SourcedSong => ({
  imageUrl: null,
  spotifyTrackId: null,
  youtubeUrl: null,
  ...patch,
});
const VIDEO = "https://youtu.be/dQw4w9WgXcQ";
const WATCH = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

test("Spotify art or a Spotify track links back to Spotify", () => {
  const track = {
    provider: "spotify",
    href: "https://open.spotify.com/track/abc",
  };
  assert.deepEqual(
    songSource(
      song({ imageUrl: "https://i.scdn.co/image/x", spotifyTrackId: "abc" }),
    ),
    track,
  );
  assert.deepEqual(songSource(song({ spotifyTrackId: "abc" })), track);
  assert.deepEqual(
    songSource(song({ imageUrl: "https://i.scdn.co/image/x" })),
    { provider: "spotify", href: "https://open.spotify.com" },
  );
});

test("a YouTube thumbnail is credited to YouTube, even as a fallback", () => {
  const credit = { provider: "youtube", href: WATCH };
  assert.deepEqual(songSource(song({ youtubeUrl: VIDEO })), credit);
  assert.deepEqual(
    songSource(song({ youtubeUrl: VIDEO, spotifyTrackId: "abc" })),
    credit,
  );
  assert.deepEqual(
    songSource(
      song({ imageUrl: "https://i.ytimg.com/vi/dQw4w9WgXcQ/hqdefault.jpg" }),
    ),
    credit,
  );
  assert.equal(
    songSource(song({ source: "youtube", youtubeUrl: VIDEO }))?.provider,
    "youtube",
  );
});

test("other art and typed songs get no credit", () => {
  assert.equal(songSource(song({})), null);
  assert.equal(
    songSource(
      song({
        imageUrl: "https://is1-ssl.mzstatic.com/image/x.jpg",
        spotifyTrackId: "abc",
        youtubeUrl: VIDEO,
      }),
    ),
    null,
  );
  assert.equal(
    songSource(song({ imageUrl: "https://evil-scdn.co.example/x" })),
    null,
  );
});
