"use client";

import { X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toastLayerProps } from "@/lib/overlay-layers";
import { cn } from "@/lib/utils";

/** Length of the exit animation; the toast unmounts once it has played. */
export const TOAST_EXIT_MS = 150;

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Bottom-center toast with an enter and exit animation and a close button.
 * Dismissing (close button, click when `dismissOnClick`, or the `duration`
 * timer) plays the exit, then calls `onDismiss`. A new `resetKey` restarts it.
 */
export function Toast({
  children,
  onDismiss,
  testId,
  className,
  duration = 5000,
  resetKey,
  dismissOnClick = false,
}: {
  children: ReactNode;
  onDismiss: () => void;
  testId: string;
  /** Colors and the bottom offset; the shell supplies the rest. */
  className?: string;
  /** Milliseconds until it dismisses itself; null keeps it until dismissed. */
  duration?: number | null;
  resetKey?: unknown;
  dismissOnClick?: boolean;
}) {
  const [leaving, setLeaving] = useState(false);
  const [seenKey, setSeenKey] = useState(resetKey);
  if (seenKey !== resetKey) {
    setSeenKey(resetKey);
    setLeaving(false);
  }
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  });
  const dismiss = useCallback(() => setLeaving(true), []);

  useEffect(() => {
    if (leaving || duration === null) return;
    const t = setTimeout(dismiss, duration);
    return () => clearTimeout(t);
  }, [leaving, duration, resetKey, dismiss]);

  useEffect(() => {
    if (!leaving) return;
    const t = setTimeout(
      () => onDismissRef.current(),
      prefersReducedMotion() ? 0 : TOAST_EXIT_MS,
    );
    return () => clearTimeout(t);
  }, [leaving]);

  return (
    <div
      role="status"
      aria-live="polite"
      {...toastLayerProps}
      data-testid={testId}
      data-state={leaving ? "closed" : "open"}
      onClick={dismissOnClick ? dismiss : undefined}
      className={cn(
        "fixed inset-x-4 z-[60] mx-auto flex w-fit max-w-sm items-center gap-2 rounded-2xl py-2 pr-2 pl-4 text-sm shadow-lift animation-duration-150 fill-mode-forwards md:bottom-6 motion-reduce:animate-none",
        leaving
          ? "animate-out fade-out-0 slide-out-to-bottom-2"
          : "animate-in fade-in-0 slide-in-from-bottom-2",
        dismissOnClick && "cursor-pointer",
        className,
      )}
    >
      {children}
      <button
        type="button"
        aria-label="Dismiss"
        data-testid={`${testId}-close`}
        onClick={(e) => {
          e.stopPropagation();
          dismiss();
        }}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-current outline-none hover:bg-current/15 focus-visible:ring-3 focus-visible:ring-current/60"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
