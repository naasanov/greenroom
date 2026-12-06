"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Bottom-center notice above the mobile tab bar; stays until dismissed.
 * Uses fixed dark colors so it stays dark in both themes.
 */
export function StagingToast({
  onRefresh,
  onDismiss,
}: {
  onRefresh: () => void;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="staging-toast"
      className="fixed inset-x-4 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1rem)] z-[60] mx-auto flex w-fit max-w-sm items-center gap-2 rounded-2xl bg-neutral-900 py-2 pr-2 pl-4 text-sm text-neutral-50 shadow-lift ring-1 ring-white/15 md:bottom-6"
    >
      <span>New version is live</span>
      <Button
        size="sm"
        className="bg-neutral-50 text-neutral-900 hover:bg-white focus-visible:ring-white/60"
        onClick={onRefresh}
      >
        Refresh
      </Button>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-neutral-200 outline-none hover:bg-white/15 hover:text-white focus-visible:ring-3 focus-visible:ring-white/60"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
