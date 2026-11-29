"use client";

import { X } from "lucide-react";

/** Bottom drawer shell shared by the marker, speed and transpose sheets; sits inside the viewer, not a portal. */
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
  return (
    <div
      role="dialog"
      aria-label={label}
      data-testid={testId}
      className="absolute inset-x-0 bottom-0 z-20 flex animate-in flex-col gap-3 rounded-t-2xl border-t border-white/15 bg-neutral-900 p-4 pb-safe text-white shadow-2xl duration-200 slide-in-from-bottom"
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
