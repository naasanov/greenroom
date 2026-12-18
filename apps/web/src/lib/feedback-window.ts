import { useEffect, useRef, type SyntheticEvent } from "react";
import {
  feedbackLayerProps,
  handlesEscape,
  inFeedbackWindow,
} from "@/lib/overlay-layers";

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** Marks the opener button so overlays treat pressing it as inside. */
export const feedbackOpenerProps = feedbackLayerProps;

// The window is portaled to body, so stopping focus, wheel and touch events there
// keeps them from document listeners (Radix focus traps, react-remove-scroll).
// aria-live keeps Radix modals from setting aria-hidden on the window.
export const feedbackWindowProps = {
  ...feedbackOpenerProps,
  "aria-live": "off",
  onFocus: stop,
  onWheel: stop,
  onTouchStart: stop,
  onTouchMove: stop,
} as const;

/**
 * While active, Escape inside the window goes to `onEscape` alone, and focus
 * moving into the window is reported without a destination so open Radix focus
 * traps do not pull it back.
 */
export function useFeedbackWindowGuards(active: boolean, onEscape: () => void) {
  const escapeRef = useRef(onEscape);
  useEffect(() => {
    escapeRef.current = onEscape;
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (e: KeyboardEvent) => {
      if (!handlesEscape("feedback-window", e)) return;
      e.stopPropagation();
      escapeRef.current();
    };
    const onFocusOut = (e: FocusEvent) => {
      if (inFeedbackWindow(e.relatedTarget)) {
        Object.defineProperty(e, "relatedTarget", { value: null });
      }
    };
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("focusout", onFocusOut, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("focusout", onFocusOut, true);
    };
  }, [active]);
}
