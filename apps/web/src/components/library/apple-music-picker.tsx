"use client";

import { ExternalLink } from "lucide-react";
import { APPLE_MUSIC_ERROR_CODES } from "@greenroom/shared";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api";
import {
  useAppleMusicPlaylists,
  useAppleMusicStatus,
  useConnectAppleMusic,
} from "@/lib/queries/apple-music";

export interface PickedPlaylist {
  id: string;
  name: string;
}

/**
 * The person's own Apple Music playlists, connecting in place first.
 * Renders nothing when the server has Apple Music off.
 */
export function AppleMusicPicker({
  bandId,
  selectedId,
  onPick,
}: {
  bandId: string;
  selectedId: string | null;
  onPick: (playlist: PickedPlaylist) => void;
}) {
  const status = useAppleMusicStatus();
  const available = status.data?.available === true;
  const connected = status.data?.connected === true;
  const connecting = useConnectAppleMusic(
    available && !connected,
    status.data?.fake === true,
  );
  const playlists = useAppleMusicPlaylists(bandId, available && connected);
  if (!available) return null;
  const { phase, load } = connecting;
  const waiting = phase === "waiting";
  const needsSubscription =
    isApiError(playlists.error, 409) &&
    playlists.error.code === APPLE_MUSIC_ERROR_CODES.subscriptionRequired;

  return (
    <section
      data-testid="import-apple-music"
      aria-label="Your Apple Music playlists"
      className="flex min-w-0 flex-col gap-2"
    >
      {connected ? (
        <>
          <p className="text-sm font-medium">Your Apple Music playlists</p>
          {playlists.data ? (
            playlists.data.playlists.length > 0 ? (
              <ul className="flex max-h-48 flex-col gap-1 overflow-y-auto">
                {playlists.data.playlists.map((p) => (
                  <li key={p.id} className="min-w-0">
                    <Button
                      type="button"
                      variant={p.id === selectedId ? "secondary" : "outline"}
                      aria-pressed={p.id === selectedId}
                      className="w-full min-w-0 justify-start"
                      onClick={() => onPick(p)}
                    >
                      <span className="truncate">{p.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : (
              <p role="status" className="text-sm text-muted-foreground">
                No playlists in your Apple Music library.
              </p>
            )
          ) : playlists.isError ? (
            <p role="alert" className="text-sm text-destructive">
              {needsSubscription
                ? "Reading your playlists needs an active Apple Music subscription."
                : "Couldn't load your playlists."}{" "}
              <Button
                type="button"
                variant="link"
                size="sm"
                className="h-auto p-0 align-baseline text-sm"
                onClick={() => void playlists.refetch()}
              >
                Try again
              </Button>
            </p>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              Loading your playlists...
            </p>
          )}
        </>
      ) : waiting ? (
        <>
          <Button type="button" variant="outline" onClick={connecting.cancel}>
            Cancel Apple Music sign-in
          </Button>
          <p role="status" className="text-sm text-muted-foreground">
            Waiting for you to sign in. If no window opened, cancel and try
            again.
          </p>
        </>
      ) : (
        <>
          <Button
            type="button"
            variant="outline"
            data-testid="import-apple-music-connect"
            disabled={load === "loading"}
            onClick={load === "failed" ? connecting.reload : connecting.connect}
          >
            {phase === "failed" || load === "failed"
              ? "Try Apple Music again"
              : "Connect Apple Music to pick a playlist"}
            <ExternalLink />
          </Button>
          {phase === "failed" || load === "failed" ? (
            <p role="alert" className="text-sm text-destructive">
              Couldn&apos;t connect Apple Music. Reading your playlists needs an
              Apple Music subscription.
            </p>
          ) : null}
        </>
      )}
    </section>
  );
}
