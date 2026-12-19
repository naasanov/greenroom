"use client";

import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  FILES_ERROR_CODES,
  MEDIA_ERROR_CODES,
  moveFilesResultSchema,
  type FileEntry,
} from "@greenroom/shared";
import { api, isApiError } from "@/lib/api";
import { filesKeys } from "@/lib/queries/files";
import { useSingleFlight } from "@/lib/use-single-flight";
import { dragGroup } from "./drag-group";

function moveErrorText(e: unknown): string {
  if (isApiError(e, 404)) return "Some of those items are no longer in Drive.";
  if (isApiError(e, 503) && e.code === MEDIA_ERROR_CODES.driveUnavailable)
    return "Google Drive is not responding right now. Try again in a moment.";
  if (isApiError(e, 409) && e.code === FILES_ERROR_CODES.moveProtected)
    return "Gig folders, the gigs folder, and Profile photos can't be moved.";
  if (isApiError(e, 422)) {
    if (e.code === FILES_ERROR_CODES.moveInvalidTarget)
      return "A folder can't be moved into itself or its subfolders.";
    if (e.code === FILES_ERROR_CODES.useGigMedia)
      return "Gig media is moved from the gig's media page.";
    if (e.code === FILES_ERROR_CODES.outsideRoot)
      return "That folder is no longer in Files.";
  }
  return "Could not move those items.";
}

/**
 * Moves Files entries into a folder, from the Move drawer (`targets` is the drawer's
 * open state) or by dragging onto a folder row. One move runs at a time; the Files
 * and song-file caches refresh whether it succeeds or fails part way.
 */
export function useFilesMove(
  bandId: string,
  notify: (text: string) => void,
  onMoved: () => void,
) {
  const qc = useQueryClient();
  const [targets, setTargets] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: (v: { ids: string[]; folderId: string }) =>
      api(`/bands/${bandId}/files/items/move`, {
        method: "POST",
        body: v,
        schema: moveFilesResultSchema,
      }),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: filesKeys.all(bandId) });
      void qc.invalidateQueries({ queryKey: ["bands", bandId, "songs"] });
    },
  });
  const { run, pending } = useSingleFlight(
    async (
      entries: FileEntry[],
      folder: { id: string; name: string },
      fromDrawer: boolean,
    ) => {
      try {
        const res = await mutation.mutateAsync({
          ids: entries.map((e) => e.id),
          folderId: folder.id,
        });
        setTargets(null);
        onMoved();
        const what =
          entries.length === 1
            ? `"${entries[0]!.name}"`
            : `${entries.length} items`;
        notify(
          res.moved === 0
            ? `${what} already in "${folder.name}"`
            : `Moved ${what} to "${folder.name}"`,
        );
      } catch (e) {
        if (fromDrawer) setError(moveErrorText(e));
        else notify(moveErrorText(e));
      }
    },
  );
  return {
    targets,
    error,
    pending,
    open: (entries: FileEntry[]) => {
      setError(null);
      setTargets(entries);
    },
    close: () => setTargets(null),
    /** Moves the drawer's entries into `folder`. */
    submit: (folder: { id: string; name: string }) =>
      targets ? run(targets, folder, true) : undefined,
    /** Moves what a drag of `draggedId` carries into a folder row of `items`; dropping a folder on itself does nothing. */
    dropOn: (
      draggedId: string,
      folderId: string,
      items: FileEntry[],
      selected: Set<string> | null,
    ) => {
      const group = dragGroup(draggedId, items, selected);
      const folder = items.find((i) => i.id === folderId);
      if (!folder || !group.length || group.some((g) => g.id === folder.id))
        return;
      return run(group, { id: folder.id, name: folder.name }, false);
    },
  };
}
