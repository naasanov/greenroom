"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { userSchema, type MusicProvider } from "@greenroom/shared";
import { api } from "@/lib/api";
import { keys } from "@/lib/queries";

/** Saves the signed-in user's music app (null clears it) and refreshes the cached profile. */
export function useSetMusicProvider() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (musicProvider: MusicProvider | null) =>
      api("/auth/me", {
        method: "PATCH",
        body: { musicProvider },
        schema: userSchema,
      }),
    onSuccess: (user) => qc.setQueryData(keys.me, user),
  });
}
