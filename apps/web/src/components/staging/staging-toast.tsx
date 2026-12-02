"use client";

import { X } from "lucide-react";
import { Button } from "@/components/ui/button";

/** Bottom-center notice above the mobile tab bar; stays until dismissed. */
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
      className="fixed inset-x-4 bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1rem)] z-[60] mx-auto flex w-fit max-w-sm items-center gap-2 rounded-2xl bg-foreground py-2 pr-2 pl-4 text-sm text-background shadow-lift md:bottom-6"
    >
      <span>New version is live</span>
      <Button size="sm" variant="secondary" onClick={onRefresh}>
        Refresh
      </Button>
      <button
        type="button"
        aria-label="Dismiss"
        onClick={onDismiss}
        className="flex size-8 shrink-0 items-center justify-center rounded-full outline-none hover:bg-background/15 focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <X className="size-4" />
      </button>
    </div>
  );
}
