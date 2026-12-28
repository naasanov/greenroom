"use client";

import { useEffect, useRef, type PointerEvent, type MouseEvent } from "react";

const HOLD_MS = 500;
const SLOP_PX = 10;

/**
 * Touch long press on an element. Cancels on movement past a small slop, on release,
 * on `pointercancel` (the browser started a scroll) and when a second finger lands.
 * The click that ends a fired press is swallowed, and Android's long-press context
 * menu is suppressed so it cannot open the item menu on top of the selection.
 */
export function useLongPress(onLongPress: () => void, enabled: boolean) {
  const press = useRef<{
    id: number;
    x: number;
    y: number;
    timer: number;
  } | null>(null);
  const fired = useRef(false);
  const latest = useRef(onLongPress);
  latest.current = onLongPress;

  const cancel = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancel, []);

  return {
    props: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        fired.current = false;
        if (e.pointerType !== "touch" || !enabled) return;
        // A second finger (pinch, two-finger scroll) is never a long press.
        if (press.current) return cancel();
        const target = e.target as HTMLElement;
        if (target.closest("button")) return;
        press.current = {
          id: e.pointerId,
          x: e.clientX,
          y: e.clientY,
          timer: window.setTimeout(() => {
            press.current = null;
            fired.current = true;
            latest.current();
          }, HOLD_MS),
        };
      },
      onPointerMove: (e: PointerEvent<HTMLElement>) => {
        const p = press.current;
        if (!p || p.id !== e.pointerId) return;
        if (Math.hypot(e.clientX - p.x, e.clientY - p.y) > SLOP_PX) cancel();
      },
      onPointerUp: (e: PointerEvent<HTMLElement>) => {
        if (press.current?.id === e.pointerId) cancel();
      },
      onPointerCancel: (e: PointerEvent<HTMLElement>) => {
        if (press.current?.id === e.pointerId) cancel();
      },
      onClickCapture: (e: MouseEvent<HTMLElement>) => {
        if (!fired.current) return;
        fired.current = false;
        e.preventDefault();
        e.stopPropagation();
      },
    },
    /** True when a touch long press owns this context menu event. */
    ownsContextMenu: (e: MouseEvent<HTMLElement>) => {
      // The browser's own long-press menu can land just before the timer; it counts as the press.
      if (press.current) {
        cancel();
        fired.current = true;
        latest.current();
      }
      if (fired.current) e.preventDefault();
      return fired.current;
    },
  };
}
