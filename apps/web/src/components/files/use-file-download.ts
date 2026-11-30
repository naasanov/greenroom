"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import { startDownload } from "@/components/media/media-download";
import { filesContentUrl, filesKeys } from "@/lib/queries/files";

export const FILE_NOT_FOUND = "File not found";
export const DOWNLOAD_FAILED = "Could not download file";

/** Asks for one byte so a missing file surfaces as a status without streaming the body. */
async function fileStatus(url: string): Promise<number> {
  const res = await fetch(url, {
    credentials: "include",
    headers: { Range: "bytes=0-0" },
  });
  void res.body?.cancel();
  return res.status;
}

/**
 * Returns a download starter for Files entries. A cheap ranged request runs first;
 * the browser download only starts when the file exists, otherwise `notify` gets a message.
 */
export function useFileDownload(
  bandId: string,
  notify: (text: string) => void,
) {
  const qc = useQueryClient();
  return useCallback(
    async (entry: { id: string; name: string }) => {
      const url = filesContentUrl(bandId, entry.id, true);
      let status: number;
      try {
        status = await fileStatus(url);
      } catch {
        notify(DOWNLOAD_FAILED);
        return;
      }
      if (status === 404) {
        void qc.invalidateQueries({ queryKey: filesKeys.all(bandId) });
        notify(FILE_NOT_FOUND);
      } else if (status >= 400 && status !== 416) {
        notify(DOWNLOAD_FAILED);
      } else {
        startDownload(url, entry.name);
      }
    },
    [bandId, notify, qc],
  );
}
