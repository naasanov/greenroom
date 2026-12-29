"use client";

import { Button } from "@/components/ui/button";
import { Toast } from "@/components/ui/toast";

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
    <Toast
      testId="staging-toast"
      duration={null}
      onDismiss={onDismiss}
      className="bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+1rem)] bg-neutral-900 text-neutral-50 ring-1 ring-white/15"
    >
      <span>New version is live</span>
      <Button
        size="sm"
        className="bg-neutral-50 text-neutral-900 hover:bg-white focus-visible:ring-white/60"
        onClick={onRefresh}
      >
        Refresh
      </Button>
    </Toast>
  );
}
