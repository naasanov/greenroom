import { test } from "node:test";
import assert from "node:assert/strict";
import { SongIndex } from "./song-match.js";

const index = () => {
  const built = new SongIndex([
    {
      id: "own",
      title: "Harbor Lights",
      artist: "The Owls",
      spotifyTrackId: null,
      appleMusicId: "11",
    },
  ]);
  built.addAppleMusicId("linked", "22");
  return built;
};

test("matches an Apple Music id from the song or its link", () => {
  assert.equal(index().find({ title: "Other", appleMusicId: "11" }), "own");
  assert.equal(index().find({ title: "Other", appleMusicId: "22" }), "linked");
});

test("falls back to title and artist when the id is unknown", () => {
  const probe = { title: "harbor lights!", artist: "the owls" };
  assert.equal(index().find({ ...probe, appleMusicId: "99" }), "own");
  assert.equal(index().find({ title: "Other", appleMusicId: "99" }), null);
});
