"use client";

import { useCallback } from "react";
import { useFilesUploads } from "@/components/media/upload/upload-provider";

/**
 * Upload entry point for the Files tab. Files go through the shared upload
 * store; `folderId` is a Drive folder id or "root". `entries` are the band's
 * Files-tab queue entries, whichever folder they target.
 */
export function useFilesUpload(bandId: string) {
  const { store, entries } = useFilesUploads();

  const startUpload = useCallback(
    (files: File[], folderId: string) => {
      if (files.length === 0) return;
      store.addToFolder(bandId, folderId, files);
    },
    [store, bandId],
  );

  const openPicker = useCallback(
    (folderId: string) => {
      const input = document.createElement("input");
      input.type = "file";
      input.multiple = true;
      input.onchange = () =>
        startUpload(Array.from(input.files ?? []), folderId);
      input.click();
    },
    [startUpload],
  );

  const mine = entries.filter((e) => e.bandId === bandId);

  return { store, startUpload, openPicker, entries: mine };
}
