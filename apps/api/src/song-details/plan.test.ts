import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adoptFields,
  clipText,
  editedFields,
  holdsFetchedLength,
  isYoutubeVideoId,
  providerSeconds,
  pauseMs,
  PROVIDER_FIELDS,
  planRefresh,
} from "./plan.js";

const song = {
  title: "Old title",
  artist: "Band",
  durationSeconds: 200,
  imageUrl: null,
};

test("planRefresh writes only recorded fields the song still holds", () => {
  const plan = planRefresh(
    { ...song, artist: "Typed by hand" },
    { title: "Old title", artist: "Band" },
    { title: "New title", artist: "Band II", durationSeconds: 210 },
  );
  assert.deepEqual(plan.patch, { title: "New title" });
  assert.deepEqual(plan.details, { title: "New title" });
});

test("planRefresh never replaces a value with a blank one", () => {
  const plan = planRefresh(
    song,
    { title: "Old title", durationSeconds: 200 },
    { title: null, durationSeconds: null },
  );
  assert.deepEqual(plan.patch, {});
  assert.deepEqual(plan.details, { title: "Old title", durationSeconds: 200 });
});

test("planRefresh refills a length that was deleted for age", () => {
  const plan = planRefresh(
    { ...song, durationSeconds: null },
    { durationSeconds: null },
    { durationSeconds: 215 },
  );
  assert.deepEqual(plan.patch, { durationSeconds: 215 });
});

test("adoptFields claims only values equal to the provider's", () => {
  assert.deepEqual(
    adoptFields(
      song,
      {
        title: "Old title",
        artist: "Other",
        durationSeconds: 200,
        imageUrl: null,
      },
      PROVIDER_FIELDS.spotify,
    ),
    { title: "Old title", durationSeconds: 200 },
  );
  assert.deepEqual(
    adoptFields(
      song,
      { title: "Old title", durationSeconds: 200 },
      PROVIDER_FIELDS.youtube,
    ),
    { durationSeconds: 200 },
  );
});

test("editedFields lists only the values an edit changes", () => {
  assert.deepEqual(editedFields(song, { title: "Old title", artist: null }), [
    "artist",
  ]);
  assert.deepEqual(editedFields(song, {}), []);
});

test("pauseMs doubles to a day and honors a longer provider wait", () => {
  assert.equal(pauseMs(1), 15 * 60_000);
  assert.equal(pauseMs(3), 60 * 60_000);
  assert.equal(pauseMs(30), 24 * 60 * 60_000);
  assert.equal(pauseMs(1, 7200), 7_200_000);
});

test("holdsFetchedLength needs a real length, so a null claim keeps no source", () => {
  assert.equal(holdsFetchedLength(215, 215), true);
  assert.equal(holdsFetchedLength(null, null), false);
  assert.equal(holdsFetchedLength(undefined, null), false);
  assert.equal(holdsFetchedLength(215, 100), false);
});

test("providerSeconds reads a missing or zero length as none", () => {
  for (const none of [null, undefined, 0, 0.4, Number.NaN]) {
    assert.equal(providerSeconds(none), null);
  }
  assert.equal(providerSeconds(222.6), 223);
  assert.equal(providerSeconds(100_000), 86_400);
});

test("clipText never splits a surrogate pair", () => {
  assert.equal(clipText("ab\u{1F3B8}", 3), "ab");
  assert.equal(clipText("ab\u{1F3B8}", 4), "ab\u{1F3B8}");
});

test("isYoutubeVideoId accepts only 11 id characters", () => {
  assert.equal(isYoutubeVideoId("fakeVid0001"), true);
  for (const bad of ["short", "fakeVid00012", "fakeVid,001", ""]) {
    assert.equal(isYoutubeVideoId(bad), false);
  }
});
