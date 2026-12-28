"use client";

import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { z } from "zod";
import {
  bandDriveItemSchema,
  fileEntrySchema,
  filesFolderListingSchema,
  setFileSongsResultSchema,
} from "@greenroom/shared";
import { api, getApiUrl, isApiError } from "@/lib/api";

const base = (bandId: string) => `/bands/${bandId}/files`;

export const filesKeys = {
  all: (bandId: string) => ["bands", bandId, "files"] as const,
  folder: (bandId: string, folderId: string) =>
    ["bands", bandId, "files", "folder", folderId] as const,
};

/** The cache key for the Drive files linked to one song. */
export const songFilesKey = (bandId: string, songId: string) =>
  ["bands", bandId, "songs", songId, "files"] as const;

export const filesThumbnailUrl = (bandId: string, fileId: string) =>
  `${getApiUrl()}${base(bandId)}/items/${encodeURIComponent(fileId)}/thumbnail`;

export const filesContentUrl = (
  bandId: string,
  fileId: string,
  download = false,
) =>
  `${getApiUrl()}${base(bandId)}/items/${encodeURIComponent(fileId)}/content${
    download ? "?download=1" : ""
  }`;

/** Shared by the Files view and idle/intent prefetch so both fill the same cache entry. */
export const filesFolderQuery = (bandId: string, folderId: string) => ({
  queryKey: filesKeys.folder(bandId, folderId),
  retry: (count: number, e: unknown) =>
    !(isApiError(e, 404) || isApiError(e, 409)) && count < 2,
  queryFn: () =>
    api(`${base(bandId)}/folder/${encodeURIComponent(folderId)}`, {
      schema: filesFolderListingSchema,
    }),
});

/** One folder of the band's Files tree; `folderId` is a Drive id or "root". */
export function useFilesFolder(
  bandId: string,
  folderId: string,
  enabled = true,
) {
  return useQuery({ ...filesFolderQuery(bandId, folderId), enabled });
}

/** The same listing for pickers and labels: one attempt, null is the root. */
export function useFolderListing(
  bandId: string,
  folderId: string | null,
  enabled = true,
) {
  return useQuery({
    ...filesFolderQuery(bandId, folderId ?? "root"),
    enabled,
    gcTime: 0,
    retry: false,
  });
}

function useInvalidateFiles(bandId: string) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: filesKeys.all(bandId) });
}

export function useCreateFilesFolder(bandId: string) {
  const invalidate = useInvalidateFiles(bandId);
  return useMutation({
    mutationFn: (v: { parentId: string; name: string }) =>
      api(`${base(bandId)}/folders`, {
        method: "POST",
        body: v,
        schema: fileEntrySchema,
      }),
    onSuccess: invalidate,
  });
}

export function useRenameFile(bandId: string) {
  const invalidate = useInvalidateFiles(bandId);
  return useMutation({
    mutationFn: (v: { fileId: string; name: string }) =>
      api(`${base(bandId)}/items/${encodeURIComponent(v.fileId)}`, {
        method: "PATCH",
        body: { name: v.name },
        schema: z.object({ id: z.string(), name: z.string() }),
      }),
    onSuccess: invalidate,
  });
}

export function useTrashFiles(bandId: string) {
  const invalidate = useInvalidateFiles(bandId);
  return useMutation({
    mutationFn: (ids: string[]) =>
      api(`${base(bandId)}/items/trash`, {
        method: "POST",
        body: { ids },
        schema: z.object({ trashed: z.number() }),
      }),
    onSuccess: invalidate,
  });
}

/**
 * Replaces the full song set of a Drive file or folder. Passing `songId` also
 * refreshes that song's linked-files list (used by the song sheet).
 */
export function useSetFileSongs(bandId: string, songId?: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidateFiles(bandId);
  return useMutation({
    mutationKey: [...filesKeys.all(bandId), "set-songs"],
    mutationFn: (v: { fileId: string; songIds: string[] }) =>
      api(`${base(bandId)}/items/${encodeURIComponent(v.fileId)}/songs`, {
        method: "PUT",
        body: { songIds: v.songIds },
        schema: setFileSongsResultSchema,
      }),
    onSuccess: () => {
      if (songId) {
        void qc.invalidateQueries({ queryKey: songFilesKey(bandId, songId) });
      }
      return invalidate();
    },
  });
}

/**
 * Adds songs to several entries without removing any existing link. Each entry
 * is sent its current links (read fresh) plus the new songs, one at a time.
 */
export function useAddSongsToFiles(bandId: string) {
  const qc = useQueryClient();
  const invalidate = useInvalidateFiles(bandId);
  return useMutation({
    mutationKey: [...filesKeys.all(bandId), "add-songs"],
    mutationFn: async (v: {
      folderId: string;
      fileIds: string[];
      songIds: string[];
    }) => {
      const listing = await qc.fetchQuery({
        ...filesFolderQuery(bandId, v.folderId),
        staleTime: 0,
      });
      const byId = new Map(listing.items.map((i) => [i.id, i]));
      for (const fileId of v.fileIds) {
        const entry = byId.get(fileId);
        if (!entry) throw new Error("File is no longer in this folder");
        const current = entry.songLinks.map((l) => l.songId);
        await api(`${base(bandId)}/items/${encodeURIComponent(fileId)}/songs`, {
          method: "PUT",
          body: { songIds: [...new Set([...current, ...v.songIds])] },
          schema: setFileSongsResultSchema,
        });
      }
    },
    onSettled: invalidate,
  });
}

/** The query for a Drive item inside the band's Files root; a 404 means outside it. */
export const driveItemQuery = (bandId: string, itemId: string) => ({
  queryKey: [...filesKeys.all(bandId), "item", itemId] as const,
  retry: false,
  staleTime: 60_000,
  queryFn: () =>
    api(`${base(bandId)}/items/${encodeURIComponent(itemId)}`, {
      schema: bandDriveItemSchema,
    }),
});

/** The item behind a pasted Drive link, or no data when it is outside the band's Drive or unreadable. */
export function useBandDriveItem(bandId: string, itemId: string | null) {
  return useQuery({
    ...driveItemQuery(bandId, itemId ?? ""),
    enabled: itemId !== null,
  });
}

/** True while any song link change to a Drive item is in flight. */
export function useIsSettingFileSongs(bandId: string) {
  return (
    useIsMutating({ mutationKey: [...filesKeys.all(bandId), "set-songs"] }) > 0
  );
}
