"use client";

import { Loader2, X } from "lucide-react";
import { useCallback, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

export const PICKER_HINT =
  "Large batches can take a minute to prepare after you pick them.";

/** True on touch-first phones and tablets; false on desktop and during SSR. */
export function isPhoneClass(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.matchMedia("(pointer: coarse)").matches ||
    /Android|iPhone|iPad|iPod|Mobi/i.test(navigator.userAgent)
  );
}

/**
 * Tracks the wait between opening a file input's picker and its files arriving.
 * Every way of opening the picker clicks the input, and drag and drop does not.
 * The wait is only tracked on phone-class devices, checked at click time.
 * The listeners are native because React only listens for `cancel` on dialogs.
 */
export function usePickerWait() {
  const [waiting, setWaiting] = useState(false);
  const input = useRef<HTMLInputElement | null>(null);
  const dismiss = useCallback(() => setWaiting(false), []);
  const ref = useCallback(
    (el: HTMLInputElement | null) => {
      if (!el) return;
      input.current = el;
      const start = () => setWaiting(isPhoneClass());
      el.addEventListener("click", start);
      el.addEventListener("change", dismiss);
      el.addEventListener("cancel", dismiss);
      return () => {
        input.current = null;
        el.removeEventListener("click", start);
        el.removeEventListener("change", dismiss);
        el.removeEventListener("cancel", dismiss);
      };
    },
    [dismiss],
  );
  const open = useCallback(() => input.current?.click(), []);
  return { ref, open, waiting, dismiss };
}

/** Floating notice for that wait; dismissable in case no `cancel` event fires. */
export function PickerNotice({
  waiting,
  onDismiss,
}: {
  waiting: boolean;
  onDismiss: () => void;
}) {
  if (!waiting) return null;
  return (
    <div className="pointer-events-none fixed inset-x-4 top-1/2 z-50 flex -translate-y-1/2 justify-center">
      <div
        role="status"
        data-testid="picker-notice"
        className="pointer-events-auto flex max-w-sm items-center gap-3 rounded-2xl border bg-card py-3 pr-2 pl-4 text-sm shadow-lift"
      >
        <Loader2 className="size-5 shrink-0 animate-spin text-muted-foreground" />
        <p>Waiting for your phone to prepare the photos.</p>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Dismiss notice"
          onClick={onDismiss}
        >
          <X />
        </Button>
      </div>
    </div>
  );
}
