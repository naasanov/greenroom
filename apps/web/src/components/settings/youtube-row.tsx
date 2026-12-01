"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
import { Button } from "@/components/ui/button";
import { pathWithout } from "@/lib/queries/spotify";
import {
  connectYoutube,
  useDisconnectYoutube,
  useYoutubeStatus,
} from "@/lib/queries/youtube";

/** YouTube connection status with connect and disconnect actions. */
export function YoutubeRow() {
  const status = useYoutubeStatus();
  const disconnect = useDisconnectYoutube();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const param = params.get("youtube");
  const [message, setMessage] = useState<"connected" | "error" | null>(null);
  const [confirming, setConfirming] = useState(false);

  // Shows the result of a YouTube login once, then clears it from the URL.
  const returned = param === "connected" || param === "error" ? param : null;
  const [handled, setHandled] = useState<string | null>(null);
  if (returned !== handled && (returned || handled)) {
    setHandled(returned);
    if (returned) setMessage(returned);
  }
  useEffect(() => {
    if (returned) router.replace(pathWithout(pathname, params, ["youtube"]));
  }, [returned, pathname, params, router]);

  const connected = status.data?.connected === true;
  const displayName = status.data?.displayName;

  return (
    <div className="flex flex-col gap-2" data-testid="settings-youtube">
      <p className="text-sm font-medium">YouTube</p>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span
          data-testid="settings-youtube-status"
          className="min-w-0 truncate text-sm text-muted-foreground"
        >
          {status.isPending
            ? "Loading..."
            : connected
              ? `Connected as ${displayName ?? "YouTube user"}`
              : "Not connected"}
        </span>
        {status.data ? (
          connected ? (
            <Button
              variant="outline"
              disabled={disconnect.isPending}
              onClick={() => setConfirming(true)}
            >
              Disconnect
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={() => connectYoutube("/settings?tab=connections")}
            >
              Connect YouTube
            </Button>
          )
        ) : null}
      </div>
      {message === "connected" ? (
        <p role="status" className="text-sm text-muted-foreground">
          YouTube connected.
        </p>
      ) : message === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t connect YouTube. Try again.
        </p>
      ) : null}
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Disconnect YouTube?"
        description="You will need to connect again the next time you save a playlist to YouTube."
        confirmLabel="Disconnect"
        destructive
        onConfirm={() => {
          setMessage(null);
          disconnect.mutate();
        }}
      />
    </div>
  );
}
