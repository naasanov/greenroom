import { test } from "node:test";
import assert from "node:assert/strict";
import {
  adoptFields,
  editedFields,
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
