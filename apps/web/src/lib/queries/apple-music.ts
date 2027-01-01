"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import {
  APPLE_MUSIC_ERROR_CODES,
  type AppleMusicDeveloperToken,
  type AppleMusicExportResult,
  type AppleMusicLibraryPlaylists,
  type AppleMusicStatus,
} from "@greenroom/shared";
import { api, isApiError } from "@/lib/api";
import { prepareMusicKit, type MusicKitSignIn } from "@/lib/musickit";
import type { ExportTarget } from "@/lib/queries/spotify-export";

export const appleMusicKey = ["integrations", "apple-music"] as const;

export function useAppleMusicStatus() {
  return useQuery({
    queryKey: appleMusicKey,
    queryFn: () =>
      api("/integrations/apple-music", {
        schema: z.custom<AppleMusicStatus>(),
      }),
  });
}

/** The connected person's library playlists; read afresh each time. */
export function useAppleMusicPlaylists(bandId: string, enabled: boolean) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: [...appleMusicKey, "playlists", bandId] as const,
    queryFn: () =>
      api(`/bands/${bandId}/songs/import/apple-music/playlists`, {
        schema: z.custom<AppleMusicLibraryPlaylists>(),
      }).catch((e: unknown) => {
        // An expired sign-in flips the dialog back to the connect button.
        if (
          isApiError(e, 409) &&
          e.code === APPLE_MUSIC_ERROR_CODES.loginRequired
        ) {
          void qc.invalidateQueries({ queryKey: appleMusicKey, exact: true });
        }
        throw e;
      }),
    enabled,
    retry: false,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
}

export function useDisconnectAppleMusic() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: () => api("/integrations/apple-music", { method: "DELETE" }),
    onSuccess: () => qc.invalidateQueries({ queryKey: appleMusicKey }),
  });
}

/** Saves the library or a setlist as a playlist in the connected Apple Music library. */
export function useExportToAppleMusic(bandId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ target, name }: { target: ExportTarget; name: string }) =>
      api(
        target.kind === "library"
          ? `/bands/${bandId}/songs/export/apple-music`
          : `/bands/${bandId}/setlists/${target.setlistId}/export/apple-music`,
        {
          method: "POST",
          body:
            target.kind === "library" ? { name, sort: target.sort } : { name },
          schema: z.custom<AppleMusicExportResult>(),
        },
      ),
    onError: (e) => {
      // An expired sign-in flips the dialog back to the connect prompt.
      if (
        isApiError(e, 409) &&
        e.code === APPLE_MUSIC_ERROR_CODES.loginRequired
      ) {
        void qc.invalidateQueries({ queryKey: appleMusicKey });
      }
    },
  });
}

const fakeSignIn: MusicKitSignIn = {
  authorize: async () => `fake-music-user-${crypto.randomUUID()}`,
};

async function loadSignIn(fake: boolean): Promise<MusicKitSignIn> {
  if (fake) return fakeSignIn;
  const { token } = await api("/integrations/apple-music/developer-token", {
    schema: z.custom<AppleMusicDeveloperToken>(),
  });
  return prepareMusicKit(token);
}

export type AppleMusicConnectPhase =
  | "idle"
  /** Apple's window is open, or was blocked and never will be. */
  | "waiting"
  | "failed"
  | "connected";

/**
 * Connects the signed-in user. MusicKit is loaded ahead of the click, since
 * its window only opens straight from one. A failed attempt loads it afresh.
 */
export function useConnectAppleMusic(enabled: boolean, fake: boolean) {
  const qc = useQueryClient();
  const [phase, setPhase] = useState<AppleMusicConnectPhase>("idle");
  const [load, setLoad] = useState<"loading" | "ready" | "failed">("loading");
  const [round, setRound] = useState(0);
  const signIn = useRef<MusicKitSignIn | null>(null);
  const attempt = useRef(0);
  const [wasEnabled, setWasEnabled] = useState(enabled);
  // Turned on again (an expired sign-in): nothing is ready until it reloads.
  if (enabled !== wasEnabled) {
    setWasEnabled(enabled);
    if (enabled) setLoad("loading");
  }

  useEffect(() => {
    if (!enabled) return;
    let stale = false;
    signIn.current = null;
    loadSignIn(fake).then(
      (loaded) => {
        if (stale) return;
        signIn.current = loaded;
        setLoad("ready");
      },
      () => {
        if (!stale) setLoad("failed");
      },
    );
    return () => {
      stale = true;
    };
  }, [enabled, fake, round]);

  /** Drops the current sign-in and loads a new one. */
  const restart = useCallback((next: AppleMusicConnectPhase) => {
    attempt.current += 1;
    signIn.current = null;
    setPhase(next);
    setLoad("loading");
    setRound((r) => r + 1);
  }, []);

  const connect = useCallback(() => {
    const loaded = signIn.current;
    if (!loaded) return;
    signIn.current = null;
    const mine = ++attempt.current;
    setPhase("waiting");
    loaded
      .authorize()
      .then(async (userToken) => {
        if (attempt.current !== mine) return;
        await api("/integrations/apple-music", {
          method: "PUT",
          body: { userToken },
        });
        setPhase("connected");
        await qc.invalidateQueries({ queryKey: appleMusicKey });
      })
      .catch(() => {
        if (attempt.current === mine) restart("failed");
      });
  }, [qc, restart]);

  return {
    phase,
    load,
    connect,
    cancel: () => restart("idle"),
    /** Loads again, after a failed load or a disconnect. */
    reload: () => restart("idle"),
  };
}
