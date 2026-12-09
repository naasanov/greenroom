import { useEffect, useRef, type SyntheticEvent } from "react";

export const FEEDBACK_WINDOW_SELECTOR = "[data-feedback-window]";

/** True when the target is the feedback opener or sits inside its window. */
export function inFeedbackWindow(target: EventTarget | null): boolean {
  return (
    target instanceof Element && !!target.closest(FEEDBACK_WINDOW_SELECTOR)
  );
}

/** Wraps a Radix outside-interaction handler so the feedback window never counts as outside. */
export function ignoreFeedbackWindow<E extends Event>(
  handler?: (event: E) => void,
) {
  return (event: E) => {
    if (inFeedbackWindow(event.target)) {
      event.preventDefault();
      return;
    }
    handler?.(event);
  };
}

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** Marks the opener button so overlays treat pressing it as inside. */
export const feedbackOpenerProps = { "data-feedback-window": "" };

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
      if (e.key !== "Escape" || e.isComposing || !inFeedbackWindow(e.target)) {
        return;
      }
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
