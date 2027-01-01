"use client";

import { useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
import { Button } from "@/components/ui/button";
import {
  useAppleMusicStatus,
  useConnectAppleMusic,
  useDisconnectAppleMusic,
} from "@/lib/queries/apple-music";

/** Apple Music connect and disconnect; renders nothing when the server has it off. */
export function AppleMusicRow() {
  const status = useAppleMusicStatus();
  const disconnect = useDisconnectAppleMusic();
  const [confirming, setConfirming] = useState(false);
  const available = status.data?.available === true;
  const connected = status.data?.connected === true;
  const connecting = useConnectAppleMusic(
    available && !connected,
    status.data?.fake === true,
  );
  if (!available) return null;
  const { phase, load } = connecting;
  const waiting = phase === "waiting";

  return (
    <div className="flex flex-col gap-2" data-testid="settings-apple-music">
      <p className="text-sm font-medium">Apple Music</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span
          data-testid="settings-apple-music-status"
          className="min-w-0 truncate text-sm text-muted-foreground"
        >
          {connected ? "Connected" : "Not connected"}
        </span>
        {connected ? (
          <Button
            variant="outline"
            disabled={disconnect.isPending}
            onClick={() => setConfirming(true)}
          >
            Disconnect
          </Button>
        ) : waiting ? (
          <Button variant="outline" onClick={connecting.cancel}>
            Cancel
          </Button>
        ) : load === "failed" ? (
          <Button variant="outline" onClick={connecting.reload}>
            Try again
          </Button>
        ) : (
          <Button
            variant="outline"
            disabled={load === "loading"}
            onClick={connecting.connect}
          >
            {phase === "failed" ? "Try again" : "Connect Apple Music"}
          </Button>
        )}
      </div>
      {connected ? (
        phase === "connected" ? (
          <p role="status" className="text-sm text-muted-foreground">
            Apple Music connected.
          </p>
        ) : null
      ) : waiting ? (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for you to sign in. If no window opened, cancel and try again.
        </p>
      ) : phase === "failed" || load === "failed" ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t connect Apple Music. Saving playlists needs an Apple
          Music subscription.
        </p>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Disconnect Apple Music?"
        description="Greenroom deletes your sign-in. You can connect again at any time."
        confirmLabel="Disconnect"
        destructive
        onConfirm={() => {
          disconnect.mutate(undefined, { onSuccess: connecting.reload });
        }}
      />
    </div>
  );
}
