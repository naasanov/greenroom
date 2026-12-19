"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  FILES_ERROR_CODES,
  FILES_ZIP_MAX_ITEMS,
  MEDIA_ERROR_CODES,
  type FileEntry,
} from "@greenroom/shared";
import { startDownload } from "@/components/media/media-download";
import { isApiError } from "@/lib/api";
import { filesKeys } from "@/lib/queries/files";
import { useSingleFlight } from "@/lib/use-single-flight";
import { fetchFilesZipPlan, filesZipUrl } from "./files-zip";
import { isGoogleDoc } from "./file-utils";
import {
  DOWNLOAD_FAILED,
  FILE_NOT_FOUND,
  useFileDownload,
} from "./use-file-download";

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

const skippedDocs = (n: number) =>
  `${plural(n, "Google document was", "Google documents were")} skipped. Open ${n === 1 ? "it" : "them"} in Drive instead.`;

/** The toast text for a failed zip check. */
function zipErrorText(e: unknown): string {
  if (isApiError(e, 404)) return FILE_NOT_FOUND;
  if (isApiError(e, 503) && e.code === MEDIA_ERROR_CODES.driveUnavailable)
    return "Google Drive is not responding right now. Try again in a moment.";
  if (isApiError(e, 422)) {
    if (e.code === FILES_ERROR_CODES.zipEmpty)
      return "There is nothing to download in the selection.";
    if (e.code === FILES_ERROR_CODES.zipTooLarge)
      return `${e.message}. Select fewer items or download folders one at a time.`;
  }
  return DOWNLOAD_FAILED;
}

/**
 * Downloads Files entries: one file goes straight through `useFileDownload`, anything
 * else (several items or a folder) as a zip after a check that surfaces errors first.
 * Google documents are left out and the toast says so. Calls while one runs are ignored.
 */
export function useFilesDownload(
  bandId: string,
  notify: (text: string) => void,
) {
  const qc = useQueryClient();
  const downloadFile = useFileDownload(bandId, notify);
  const { run, pending } = useSingleFlight(async (entries: FileEntry[]) => {
    const docs = entries.filter(isGoogleDoc);
    const rest = entries.filter((e) => !isGoogleDoc(e));
    if (rest.length === 0) {
      notify(
        `Google documents can't be downloaded here. Open ${docs.length === 1 ? "it" : "them"} in Drive instead.`,
      );
      return;
    }
    if (rest.length > FILES_ZIP_MAX_ITEMS) {
      notify(`Select at most ${FILES_ZIP_MAX_ITEMS} items to download.`);
      return;
    }
    if (docs.length) notify(skippedDocs(docs.length));
    if (rest.length === 1 && rest[0]!.kind === "file") {
      await downloadFile(rest[0]!);
      return;
    }
    const ids = rest.map((e) => e.id);
    let plan;
    try {
      plan = await fetchFilesZipPlan(bandId, ids);
    } catch (e) {
      if (isApiError(e, 404))
        void qc.invalidateQueries({ queryKey: filesKeys.all(bandId) });
      notify(zipErrorText(e));
      return;
    }
    startDownload(filesZipUrl(bandId, ids));
    const skipped = docs.length + plan.skippedDocs;
    notify(
      `Downloading ${plural(plan.files, "file", "files")} as a zip.${skipped ? ` ${skippedDocs(skipped)}` : ""}`,
    );
  });
  return { download: run, pending };
}
