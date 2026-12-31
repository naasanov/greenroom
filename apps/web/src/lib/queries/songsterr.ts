"use client";

import { useQuery } from "@tanstack/react-query";
import { z } from "zod";
import type { SongsterrVersions } from "@greenroom/shared";
import { api } from "@/lib/api";

/** Songsterr versions of a song; the title and artist key a fresh lookup after an edit. */
export function useSongsterrVersions(
  bandId: string,
  song: { id: string; title: string; artist: string | null },
) {
  return useQuery({
    queryKey: ["bands", bandId, "songsterr", song.id, song.title, song.artist],
    queryFn: () =>
      api(`/bands/${bandId}/songs/${song.id}/songsterr`, {
        schema: z.custom<SongsterrVersions>(),
      }),
    retry: false,
    staleTime: 5 * 60_000,
  });
}
