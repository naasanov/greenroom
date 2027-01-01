"use client";

import { ExternalLink } from "lucide-react";
import type { ReactNode } from "react";
import { APPLE_MUSIC_ERROR_CODES, SONG_ERROR_CODES } from "@greenroom/shared";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api";
import {
  useAppleMusicStatus,
  useConnectAppleMusic,
} from "@/lib/queries/apple-music";

function failureReason(error: unknown, partial: boolean): string {
  if (isApiError(error, 409)) {
    if (error.code === APPLE_MUSIC_ERROR_CODES.loginRequired) {
      return "Your Apple Music sign-in expired. Connect again to export.";
    }
    if (error.code === APPLE_MUSIC_ERROR_CODES.subscriptionRequired) {
      return "Saving playlists needs an active Apple Music subscription.";
    }
  }
  if (
    isApiError(error, 422) &&
    error.code === SONG_ERROR_CODES.nothingToExport
  ) {
    return "None of these songs were found on Apple Music.";
  }
  return partial
    ? "The Apple Music export did not finish."
    : "Could not export to Apple Music. Please try again.";
}

/** Why the export failed, and where a partly filled playlist ended up. */
function errorMessage(error: unknown): ReactNode {
  const body = isApiError(error) ? error.body : {};
  const { playlistUrl, exported } = body;
  if (typeof playlistUrl !== "string" || typeof exported !== "number") {
    return failureReason(error, false);
  }
  return (
    <>
      {failureReason(error, true)}{" "}
      {`${exported} ${exported === 1 ? "song was" : "songs were"} saved to the playlist.`}{" "}
      <a
        href={playlistUrl}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium underline underline-offset-4"
      >
        View the playlist on Apple Music
      </a>
    </>
  );
}

/**
 * The export dialog's Apple Music action: connect in place, then export.
 * Renders nothing when the server has Apple Music off.
 */
export function AppleMusicExportAction({
  disabled,
  busy,
  pending,
  error,
  onExport,
}: {
  /** The export button is unavailable (no name yet, no rows, or another request runs). */
  disabled: boolean;
  /** Any request is running, which also holds the connect button. */
  busy: boolean;
  pending: boolean;
  error: unknown;
  onExport: () => void;
}) {
  const status = useAppleMusicStatus();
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
    <div
      data-testid="export-apple-music-action"
      className="flex min-w-0 flex-col gap-2"
    >
      {connected ? (
        <Button
          type="button"
          className="w-full min-w-0"
          data-testid="export-apple-music-button"
          disabled={disabled}
          onClick={onExport}
        >
          {pending ? "Exporting..." : "Export to Apple Music"}
        </Button>
      ) : waiting ? (
        <Button
          type="button"
          variant="outline"
          className="w-full min-w-0"
          onClick={connecting.cancel}
        >
          Cancel Apple Music sign-in
        </Button>
      ) : (
        <Button
          type="button"
          variant="outline"
          className="w-full min-w-0"
          data-testid="export-apple-music-connect-button"
          disabled={busy || load === "loading"}
          onClick={load === "failed" ? connecting.reload : connecting.connect}
        >
          {phase === "failed" || load === "failed"
            ? "Try Apple Music again"
            : "Connect to Apple Music to export"}
          <ExternalLink />
        </Button>
      )}
      {connected && phase === "connected" && !error && !pending ? (
        <p role="status" className="text-sm font-medium">
          Apple Music connected.
        </p>
      ) : null}
      {!connected && waiting ? (
        <p role="status" className="text-sm text-muted-foreground">
          Waiting for you to sign in. If no window opened, cancel and try again.
        </p>
      ) : null}
      {!connected && (phase === "failed" || load === "failed") ? (
        <p role="alert" className="text-sm text-destructive">
          Couldn&apos;t connect Apple Music. Saving playlists needs an Apple
          Music subscription.
        </p>
      ) : null}
      {error ? (
        <p
          role="alert"
          data-testid="export-apple-music-error"
          className="text-sm text-destructive"
        >
          {errorMessage(error)}
        </p>
      ) : null}
    </div>
  );
}
