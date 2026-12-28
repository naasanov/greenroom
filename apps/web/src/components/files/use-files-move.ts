"use client";

import { useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  FILES_ERROR_CODES,
  MEDIA_ERROR_CODES,
  moveFilesResultSchema,
  type FileEntry,
  type FilesFolderListing,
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
      return "Items can't be moved into themselves, their subfolders, the gigs folder, or Profile photos.";
    if (e.code === FILES_ERROR_CODES.useGigMedia)
      return "Gig media is moved from the gig's media page.";
    if (e.code === FILES_ERROR_CODES.outsideRoot)
      return "That folder is no longer in Files.";
  }
  return "Could not move those items.";
}

/**
 * Moves Files entries into a folder, from the Move drawer (`targets` is the drawer's
 * open state) or by dragging onto a folder row. One move runs at a time. Cached listings
 * drop the moved entries immediately and roll back on failure; the Files and song-file
 * caches refresh whether it succeeds or fails part way.
 */
export function useFilesMove(
  bandId: string,
  notify: (text: string) => void,
  onMoved: () => void,
) {
  const qc = useQueryClient();
  const [targets, setTargets] = useState<FileEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Bumped by reset(); a move started before it settles silently.
  const epoch = useRef(0);
  const mutation = useMutation({
    mutationFn: (v: { ids: string[]; folderId: string }) =>
      api(`/bands/${bandId}/files/items/move`, {
        method: "POST",
        body: v,
        schema: moveFilesResultSchema,
      }),
    // The moved entries leave every cached listing at once; a failure puts them back.
    onMutate: async (v) => {
      await qc.cancelQueries({ queryKey: filesKeys.all(bandId) });
      const previous = qc.getQueriesData<FilesFolderListing>({
        queryKey: filesKeys.all(bandId),
      });
      const ids = new Set(v.ids);
      qc.setQueriesData<FilesFolderListing>(
        { queryKey: filesKeys.all(bandId) },
        (old) =>
          old && Array.isArray(old.items)
            ? { ...old, items: old.items.filter((i) => !ids.has(i.id)) }
            : old,
      );
      return { previous };
    },
    onError: (_e, _v, ctx) => {
      for (const [key, data] of ctx?.previous ?? []) qc.setQueryData(key, data);
    },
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
      // The drawer and selection close at once; a refused move reopens the drawer with the reason.
      const started = epoch.current;
      setTargets(null);
      onMoved();
      try {
        const res = await mutation.mutateAsync({
          ids: entries.map((e) => e.id),
          folderId: folder.id,
        });
        if (epoch.current !== started) return;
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
        if (epoch.current !== started) return;
        if (fromDrawer) {
          setError(moveErrorText(e));
          setTargets(entries);
        } else notify(moveErrorText(e));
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
    /** Closes the drawer, clears its error, and mutes any move still in flight. */
    reset: () => {
      epoch.current++;
      setError(null);
      setTargets(null);
    },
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
