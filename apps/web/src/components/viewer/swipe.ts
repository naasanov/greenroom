export const SWIPE_PX = 50;
/** Height of a video's native control strip, where a horizontal drag seeks. */
export const VIDEO_CONTROLS_PX = 64;

/** True when a touch at height `y` lands on a video's controls. */
export function onVideoControls(
  target: Pick<Element, "tagName" | "getBoundingClientRect">,
  y: number,
): boolean {
  return (
    target.tagName === "VIDEO" &&
    y > target.getBoundingClientRect().bottom - VIDEO_CONTROLS_PX
  );
}

export interface Point {
  x: number;
  y: number;
}

/** 1 for a swipe to the next item, -1 to the previous one, 0 for a tap or a vertical drag. */
export function swipeStep(start: Point, end: Point): -1 | 0 | 1 {
  const dx = end.x - start.x;
  if (Math.abs(dx) <= SWIPE_PX || Math.abs(dx) <= Math.abs(end.y - start.y)) {
    return 0;
  }
  return dx < 0 ? 1 : -1;
}
