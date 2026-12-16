"use client";

import {
  keepPreviousData,
  queryOptions,
  useIsMutating,
  useMutation,
  useQueries,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useCallback } from "react";
import { z } from "zod";
import {
  SONG_ERROR_CODES,
  type CreateSong,
  type DeletedSong,
  type ImportProgress,
  type PlaylistCheck,
  type Reference,
  type ReferenceTag,
  type ResolveResult,
  type SongCreated,
  type SongDetail,
  type SongSort,
  type SongSummary,
  type ReferenceSuggestion,
  type UpdateSong,
} from "@greenroom/shared";
import { api, getApiUrl, isApiError, readApiError } from "@/lib/api";
import { keys } from "@/lib/queries";
import { invalidateSetlists } from "@/lib/queries/setlists";

const typed = <T>() => z.custom<T>();

const songsRoot = (bandId: string) => ["bands", bandId, "songs"] as const;

export const songKeys = {
  list: (bandId: string, q: string, sort: SongSort) =>
    [...songsRoot(bandId), "list", { q, sort }] as const,
  resolve: (bandId: string, input: string) =>
    ["bands", bandId, "song-resolve", input] as const,
  referenceTags: (bandId: string) =>
    [...songsRoot(bandId), "reference-tags"] as const,
  playlistCheck: (bandId: string, url: string) =>
    ["bands", bandId, "playlist-check", url] as const,
  importStatus: (bandId: string, importId: string) =>
    ["bands", bandId, "song-imports", importId] as const,
};

/** Thrown by `useCreateSong` when the song already exists in the library. */
export class DuplicateSongError extends Error {
  constructor(readonly songId: string) {
    super("Already in your library");
    this.name = "DuplicateSongError";
  }
}

export function useSongs(
  bandId: string | undefined,
  { q, sort }: { q: string; sort: SongSort },
  enabled = true,
) {
  return useQuery({
    queryKey: songKeys.list(bandId ?? "", q, sort),
    queryFn: () =>
      api(
        `/bands/${bandId}/songs?${new URLSearchParams({
          ...(q ? { q } : {}),
          sort,
        })}`,
        { schema: typed<SongSummary[]>() },
      ),
    enabled: !!bandId && enabled,
    placeholderData: keepPreviousData,
  });
}

const byTitleThenId = (a: SongSummary, b: SongSummary) => {
  const x = a.title.toLowerCase();
  const y = b.title.toLowerCase();
  return x < y ? -1 : x > y ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
};

/** Orders a full song list the way the API's `sort` parameter does. */
export function sortSongs(list: SongSummary[], sort: SongSort): SongSummary[] {
  const out = [...list];
  switch (sort) {
    case "recent":
      return out.sort(
        (a, b) =>
          (a.createdAt < b.createdAt
            ? 1
            : a.createdAt > b.createdAt
              ? -1
              : 0) || (a.id < b.id ? 1 : -1),
      );
    case "title":
      return out.sort(byTitleThenId);
    case "artist":
      return out.sort((a, b) => {
        if (!a.artist !== !b.artist) return a.artist ? -1 : 1;
        const x = a.artist?.toLowerCase() ?? "";
        const y = b.artist?.toLowerCase() ?? "";
        return x < y ? -1 : x > y ? 1 : byTitleThenId(a, b);
      });
    case "lastPlayed":
      return out.sort((a, b) => {
        if (!a.lastPlayedDate !== !b.lastPlayedDate)
          return a.lastPlayedDate ? -1 : 1;
        const x = a.lastPlayedDate ?? "";
        const y = b.lastPlayedDate ?? "";
        return x < y ? 1 : x > y ? -1 : byTitleThenId(a, b);
      });
    case "mostPlayed":
      return out.sort(
        (a, b) => b.setlistCount - a.setlistCount || byTitleThenId(a, b),
      );
  }
}

/**
 * The whole song list for pickers. Every sort shares one cached fetch and is
 * applied locally, so the gig drawer, setlist builder and media page reuse it.
 */
export function useSongPool(
  bandId: string | undefined,
  sort: SongSort,
  enabled = true,
) {
  const select = useCallback(
    (list: SongSummary[]) => sortSongs(list, sort),
    [sort],
  );
  return useQuery({
    queryKey: songKeys.list(bandId ?? "", "", "recent"),
    queryFn: () =>
      api(`/bands/${bandId}/songs?${new URLSearchParams({ sort: "recent" })}`, {
        schema: typed<SongSummary[]>(),
      }),
    select,
    enabled: !!bandId && enabled,
  });
}

const DETAIL_STALE_MS = 30_000;

const songDetailOptions = (bandId: string, songId: string) =>
  queryOptions({
    queryKey: keys.song(bandId, songId),
    queryFn: () =>
      api(`/bands/${bandId}/songs/${songId}`, { schema: typed<SongDetail>() }),
    staleTime: DETAIL_STALE_MS,
  });

/** Song detail; idle while `songId` is null (the add sheet). */
export function useSongDetail(bandId: string, songId: string | null) {
  return useQuery({
    ...songDetailOptions(bandId, songId ?? ""),
    enabled: !!songId,
  });
}

/** The song a URL names; a 404 answers at once, so use it before any other observer. */
export function useLinkedSong(bandId: string, songId: string | null) {
  return useQuery({
    ...songDetailOptions(bandId, songId ?? ""),
    enabled: !!songId,
    retry: (count, e) => !isApiError(e, 404) && count < 3,
  });
}

/** Finds a song's summary in any cached list query, for instant rendering. */
export function useSongSummary(
  bandId: string,
  songId: string | null,
): SongSummary | undefined {
  const qc = useQueryClient();
  if (!songId) return undefined;
  for (const [, list] of qc.getQueriesData<SongSummary[]>({
    queryKey: [...songsRoot(bandId), "list"],
  })) {
    const found = list?.find((s) => s.id === songId);
    if (found) return found;
  }
  return undefined;
}

/** Returns a function that warms the detail cache for a song id. */
export function usePrefetchSong(bandId: string) {
  const qc = useQueryClient();
  return useCallback(
    (songId: string) => {
      void qc.prefetchQuery(songDetailOptions(bandId, songId));
    },
    [qc, bandId],
  );
}

/** Smart-add lookup for the add sheet's single input. */
export function useResolveSong(bandId: string, input: string) {
  return useQuery({
    queryKey: songKeys.resolve(bandId, input),
    queryFn: () =>
      api(`/bands/${bandId}/songs/resolve`, {
        method: "POST",
        body: { input },
        schema: typed<ResolveResult>(),
      }),
    enabled: input.length > 0,
    retry: false,
    gcTime: 30_000,
  });
}

/** Whitelisted suggestions for a source link; no request without an allowed link. */
export function useSuggestedReferences(
  bandId: string,
  sourceUrl: string | null,
) {
  return useQuery({
    queryKey: ["bands", bandId, "song-suggest-references", sourceUrl] as const,
    queryFn: async () => {
      const res = await api(`/bands/${bandId}/songs/suggest-references`, {
        method: "POST",
        body: { sourceUrl },
        schema: typed<{ suggestions: ReferenceSuggestion[] }>(),
      });
      return res.suggestions;
    },
    enabled: !!sourceUrl,
    retry: false,
    staleTime: 60_000,
  });
}

/** Creates a song; a 409 duplicate surfaces as `DuplicateSongError`. */
export function useCreateSong(bandId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: CreateSong): Promise<SongCreated> => {
      const res = await fetch(`${getApiUrl()}/bands/${bandId}/songs`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!res.ok) {
        const err = await readApiError(res);
        const songId = err.body.songId;
        if (
          err.status === 409 &&
          err.code === SONG_ERROR_CODES.duplicateSong &&
          typeof songId === "string" &&
          songId
        ) {
          throw new DuplicateSongError(songId);
        }
        throw err;
      }
      return (await res.json()) as SongCreated;
    },
    onSuccess: (song) => {
      qc.setQueryData(keys.song(bandId, song.id), song);
      void qc.invalidateQueries({ queryKey: songsRoot(bandId) });
    },
  });
}

const updateSongKey = (bandId: string, songId: string) =>
  ["update-song", bandId, songId] as const;

/** True while any save of this song is in flight, from any component. */
export function useIsSongSaving(bandId: string, songId: string) {
  return useIsMutating({ mutationKey: updateSongKey(bandId, songId) }) > 0;
}

export function useUpdateSong(bandId: string, songId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationKey: updateSongKey(bandId, songId),
    mutationFn: (body: UpdateSong) =>
      api(`/bands/${bandId}/songs/${songId}`, {
        method: "PATCH",
        body,
        schema: typed<SongDetail>(),
      }),
    onSuccess: (song) => {
      qc.setQueryData(keys.song(bandId, songId), song);
      void qc.invalidateQueries({ queryKey: songsRoot(bandId) });
      invalidateSetlists(qc, bandId);
    },
  });
}

export function useDeleteSong(bandId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (songId: string) =>
      api(`/bands/${bandId}/songs/${songId}`, {
        method: "DELETE",
        schema: typed<DeletedSong>(),
      }),
    onSuccess: (_res, songId) => {
      qc.removeQueries({ queryKey: keys.song(bandId, songId) });
      // The deleted song's own detail query is gone; refetching it would 404.
      void qc.invalidateQueries({
        queryKey: songsRoot(bandId),
        predicate: (q) => q.queryKey[3] !== songId,
      });
      // Deleting a source's last song unlinks the setlists that follow it.
      invalidateSetlists(qc, bandId);
    },
  });
}

export function useStartImport(bandId: string) {
  return useMutation({
    mutationFn: (url: string) =>
      api(`/bands/${bandId}/songs/import`, {
        method: "POST",
        body: { url },
        schema: typed<ImportProgress>(),
      }),
  });
}

/** Pre-flight check for a playlist link; results are cached per link, so stale ones never show. */
export function usePlaylistCheck(bandId: string, url: string) {
  return useQuery({
    queryKey: songKeys.playlistCheck(bandId, url),
    queryFn: () =>
      api(`/bands/${bandId}/songs/import/check`, {
        method: "POST",
        body: { url },
        schema: typed<PlaylistCheck>(),
      }),
    enabled: url !== "",
    retry: false,
    staleTime: 30_000,
  });
}

/** Polls an import until it completes or fails, refreshing the list at the end. */
export function useImportProgress(bandId: string, importId: string | null) {
  const qc = useQueryClient();
  return useQuery({
    queryKey: songKeys.importStatus(bandId, importId ?? ""),
    queryFn: async () => {
      const progress = await api(`/bands/${bandId}/songs/imports/${importId}`, {
        schema: typed<ImportProgress>(),
      });
      if (progress.status === "completed" || progress.status === "failed") {
        void qc.invalidateQueries({ queryKey: songsRoot(bandId) });
      }
      return progress;
    },
    enabled: !!importId,
    refetchInterval: (query) => {
      const status = query.state.data?.status;
      return status === "completed" || status === "failed" ? false : 700;
    },
  });
}

/** Distinct reference tags used in the band, most used first. */
export function useReferenceTags(bandId: string | undefined) {
  return useQuery({
    queryKey: songKeys.referenceTags(bandId ?? ""),
    queryFn: () =>
      api(`/bands/${bandId}/songs/reference-tags`, {
        schema: typed<ReferenceTag[]>(),
      }),
    enabled: !!bandId,
    staleTime: 30_000,
  });
}

/** References for each song id, fetched through the shared detail cache. */
export function useSongReferences(bandId: string, songIds: string[]) {
  const results = useQueries({
    queries: songIds.map((id) => songDetailOptions(bandId, id)),
  });
  const byId = new Map<string, Reference[]>();
  results.forEach((r, i) => {
    if (r.data) byId.set(songIds[i]!, r.data.references);
  });
  return { byId, loading: results.some((r) => r.isPending) };
}
