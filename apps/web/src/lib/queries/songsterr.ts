"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import type { SongsterrLink, SongsterrVersions } from "@greenroom/shared";
import { api } from "@/lib/api";

const typed = <T>() => z.custom<T>();

interface LinkSong {
  id: string;
  title: string;
  artist: string | null;
}

const path = (bandId: string, songId: string) =>
  `/bands/${bandId}/songs/${songId}/songsterr`;

// Title, artist and reference are keyed so an edit to any of them looks again.
const linkKey = (bandId: string, song: LinkSong, reference: string) =>
  [
    "bands",
    bandId,
    "songsterr",
    song.id,
    song.title,
    song.artist,
    reference,
  ] as const;

export function useSongsterrLink(
  bandId: string,
  song: LinkSong,
  reference: string,
) {
  return useQuery({
    queryKey: linkKey(bandId, song, reference),
    queryFn: () =>
      api(path(bandId, song.id), { schema: typed<SongsterrLink>() }),
    retry: false,
    staleTime: 30_000,
  });
}

export function useSongsterrVersions(
  bandId: string,
  song: LinkSong,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [
      "bands",
      bandId,
      "songsterr-versions",
      song.id,
      song.title,
      song.artist,
    ],
    queryFn: () =>
      api(`${path(bandId, song.id)}/versions`, {
        schema: typed<SongsterrVersions>(),
      }),
    enabled,
    retry: false,
    staleTime: 5 * 60_000,
  });
}

export function useSetSongsterrLink(
  bandId: string,
  song: LinkSong,
  reference: string,
) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (url: string) =>
      api(path(bandId, song.id), {
        method: "PUT",
        body: { url },
        schema: typed<SongsterrLink>(),
      }),
    onSuccess: (link) =>
      qc.setQueryData(linkKey(bandId, song, reference), link),
  });
}
