"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import {
  driveStatusSchema,
  gigMediaSchema,
  songFileSchema,
} from "@greenroom/shared";
import { api } from "@/lib/api";
import { filesKeys, songFilesKey } from "@/lib/queries/files";
import { googleKeys } from "@/lib/queries/google";

/** Sets the gigs root to an existing folder, or creates a new "Gigs" folder. */
export function useSetGigsFolder(bandId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { folderId: string } | { create: true }) =>
      api(`/bands/${bandId}/integrations/google/drive/gigs-folder`, {
        method: "POST",
        body,
        schema: driveStatusSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: googleKeys.all(bandId) });
      void qc.invalidateQueries({ queryKey: filesKeys.all(bandId) });
    },
  });
}

/** Attaches an existing Drive folder as the gig's folder and imports its files. */
export function useLinkGigFolder(bandId: string, gigId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (folderId: string) =>
      api(`/bands/${bandId}/gigs/${gigId}/media/link-folder`, {
        method: "POST",
        body: { folderId },
        schema: gigMediaSchema,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: googleKeys.media(bandId) });
      void qc.invalidateQueries({ queryKey: filesKeys.all(bandId) });
    },
  });
}

/** Drive files and folders linked to a song. */
export function useSongFiles(bandId: string, songId: string) {
  return useQuery({
    queryKey: songFilesKey(bandId, songId),
    queryFn: () =>
      api(`/bands/${bandId}/songs/${songId}/files`, {
        schema: z.array(songFileSchema),
      }),
  });
}

/** Removes one song's link to a Drive file, available or not. */
export function useUnlinkSongFile(bandId: string, songId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (fileId: string) =>
      api(`/bands/${bandId}/songs/${songId}/files/${fileId}`, {
        method: "DELETE",
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: songFilesKey(bandId, songId) });
      void qc.invalidateQueries({ queryKey: filesKeys.all(bandId) });
    },
  });
}
