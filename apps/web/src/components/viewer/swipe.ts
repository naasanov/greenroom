export const SWIPE_PX = 50;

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
