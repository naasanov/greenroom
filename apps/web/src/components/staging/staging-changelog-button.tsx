"use client";

import { Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { markLiveKeySeen, useSeenLiveKey } from "./seen-live-key";
import { StagingToast } from "./staging-toast";
import { useStagingChangelog } from "./use-staging-changelog";

const Panel = dynamic(() => import("./staging-changelog-panel"), {
  ssr: false,
});

const noopSubscribe = () => () => {};

/**
 * Staging-only header button with an unread dot, the changelog sheet, and the
 * "new version is live" toast. Render it only when the staging flag is on.
 */
export function StagingChangelogButton() {
  const [open, setOpen] = useState(false);
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  const { data, error, isPending } = useStagingChangelog();
  const seen = useSeenLiveKey();
  const openerRef = useRef<HTMLButtonElement>(null);
  // The liveKey this page first saw; a later different value means a deploy.
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const liveKey = data?.liveKey ?? null;
  if (loadedKey === null && liveKey !== null) setLoadedKey(liveKey);
  const canPortal = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );

  // Keep the stored key current while the sheet is open.
  useEffect(() => {
    if (open && liveKey) markLiveKeySeen(liveKey);
  }, [open, liveKey]);

  const showDot =
    !open &&
    !!data &&
    (seen === null ? data.groups.length > 0 : data.liveKey !== seen);
  const showToast =
    liveKey !== null &&
    loadedKey !== null &&
    liveKey !== loadedKey &&
    liveKey !== dismissedKey;

  function changeOpen(next: boolean) {
    if (!next) {
      const sheet = document.querySelector(
        '[data-testid="staging-changelog-sheet"]',
      );
      if (sheet?.contains(document.activeElement)) openerRef.current?.focus();
    }
    setOpen(next);
  }

  return (
    <>
      <button
        type="button"
        aria-label="What's new on staging"
        data-testid="staging-changelog-button"
        ref={openerRef}
        onClick={() => changeOpen(true)}
        className="relative flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <Sparkles className="size-5" />
        {showDot ? (
          <span
            data-testid="staging-unread-dot"
            className="absolute top-2.5 right-2.5 size-2 rounded-full bg-primary ring-2 ring-background"
          />
        ) : null}
      </button>
      {canPortal
        ? createPortal(
            <>
              {open || data || error ? (
                <Panel
                  open={open}
                  onOpenChange={changeOpen}
                  data={data}
                  error={error}
                  loading={isPending}
                />
              ) : null}
              {showToast ? (
                <StagingToast
                  onRefresh={() => window.location.reload()}
                  onDismiss={() => setDismissedKey(liveKey)}
                />
              ) : null}
            </>,
            document.body,
          )
        : null}
    </>
  );
}
