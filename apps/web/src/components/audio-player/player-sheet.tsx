"use client";

import { useEffect, useRef } from "react";
import { X } from "lucide-react";

/**
 * Bottom drawer shell shared by the marker, speed and transpose sheets; sits inside the viewer, not a portal.
 * Full width on phones, a compact bottom-right drawer (24rem) on md+.
 */
export function PlayerSheet({
  title,
  label = title,
  closeLabel,
  testId,
  onClose,
  children,
}: {
  title: string;
  label?: string;
  closeLabel: string;
  testId: string;
  onClose(): void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  // Publishes the sheet height on its container so the scrollable content can
  // pad past it and keep the controls above the sheet reachable.
  useEffect(() => {
    const el = ref.current;
    const host = el?.parentElement;
    if (!el || !host || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() =>
      host.style.setProperty("--player-sheet-h", `${el.offsetHeight}px`),
    );
    ro.observe(el);
    return () => {
      ro.disconnect();
      host.style.removeProperty("--player-sheet-h");
    };
  }, []);

  return (
    <div
      ref={ref}
      role="dialog"
      aria-label={label}
      data-testid={testId}
      className="absolute inset-x-0 bottom-0 z-20 mx-auto flex w-full max-w-lg animate-in flex-col gap-3 rounded-t-2xl border-t border-white/15 bg-neutral-900 md:left-auto md:right-4 md:mx-0 md:w-96 md:max-w-[calc(100%-2rem)] md:border-x p-4 pb-[max(1.5rem,calc(env(safe-area-inset-bottom)+0.75rem))] text-white shadow-2xl duration-200 slide-in-from-bottom"
    >
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button
          type="button"
          aria-label={closeLabel}
          onClick={onClose}
          className="inline-flex size-11 items-center justify-center rounded-lg text-white/80 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60"
        >
          <X className="size-5" aria-hidden />
        </button>
      </div>
      {children}
    </div>
  );
}
