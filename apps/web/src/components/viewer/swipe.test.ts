import assert from "node:assert/strict";
import { test } from "node:test";
import {
  onVideoControls,
  SWIPE_PX,
  swipeStep,
  VIDEO_CONTROLS_PX,
} from "./swipe";

const from = { x: 200, y: 200 };

test("dragging left goes to the next item, right to the previous one", () => {
  assert.equal(swipeStep(from, { x: 100, y: 210 }), 1);
  assert.equal(swipeStep(from, { x: 300, y: 190 }), -1);
});

test("a drag no longer than the threshold is a tap", () => {
  assert.equal(swipeStep(from, from), 0);
  assert.equal(swipeStep(from, { x: 200 - SWIPE_PX, y: 200 }), 0);
  assert.equal(swipeStep(from, { x: 200 - SWIPE_PX - 1, y: 200 }), 1);
});

test("a mostly vertical drag is not a swipe", () => {
  assert.equal(swipeStep(from, { x: 120, y: 300 }), 0);
  assert.equal(swipeStep(from, { x: 120, y: 280 }), 0);
});

test("only the control strip of a video keeps a drag to itself", () => {
  const box = () => ({ bottom: 500 }) as DOMRect;
  const video = { tagName: "VIDEO", getBoundingClientRect: box };
  const image = { tagName: "IMG", getBoundingClientRect: box };
  assert.equal(onVideoControls(video, 500 - VIDEO_CONTROLS_PX + 1), true);
  assert.equal(onVideoControls(video, 500 - VIDEO_CONTROLS_PX), false);
  assert.equal(onVideoControls(image, 499), false);
});
