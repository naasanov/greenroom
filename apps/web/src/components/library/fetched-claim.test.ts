import assert from "node:assert/strict";
import { test } from "node:test";
import type { SongCandidate } from "@greenroom/shared";
import { fetchedClaim } from "./song-utils";

const candidate: SongCandidate = {
  source: "spotify",
  title: "Mr. Brightside",
  artist: "The Killers",
  durationSeconds: 222,
  imageUrl: null,
  spotifyTrackId: "fakeTrack1",
  youtubeUrl: null,
  references: [],
  existingSongId: null,
};

const body = {
  title: "Mr. Brightside",
  artist: "The Killers",
  durationSeconds: 222,
  imageUrl: null,
};

test("claims the details saved as given", () => {
  assert.deepEqual(fetchedClaim(candidate, body), {
    provider: "spotify",
    externalId: "fakeTrack1",
    fields: ["title", "artist", "durationSeconds"],
  });
});

test("leaves out fields changed in the form", () => {
  assert.deepEqual(
    fetchedClaim(candidate, { ...body, title: "Brightside (our key)" })?.fields,
    ["artist", "durationSeconds"],
  );
});

test("names the video of a YouTube result", () => {
  const claim = fetchedClaim(
    {
      ...candidate,
      source: "youtube",
      spotifyTrackId: null,
      youtubeUrl: "https://www.youtube.com/watch?v=fakeVid0001",
    },
    body,
  );
  assert.equal(claim?.externalId, "fakeVid0001");
});
