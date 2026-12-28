import { z } from "zod";

const driveId = z.string().trim().min(1).max(200);

/** Caps on one Files zip: selected items, files, folders walked, nesting depth, bytes. */
export const FILES_ZIP_MAX_ITEMS = 200;
export const FILES_ZIP_MAX_FILES = 1000;
export const FILES_ZIP_MAX_FOLDERS = 200;
export const FILES_ZIP_MAX_DEPTH = 10;
export const FILES_ZIP_MAX_BYTES = 5 * 1024 * 1024 * 1024;

export const moveFilesSchema = z.object({
  ids: z.array(driveId).min(1).max(200),
  /** The destination folder id, or "root" for the Files root. */
  folderId: driveId,
});
export type MoveFiles = z.infer<typeof moveFilesSchema>;

export const moveFilesResultSchema = z.object({
  moved: z.number(),
  /** Items already in the destination folder. */
  unchanged: z.number(),
});
export type MoveFilesResult = z.infer<typeof moveFilesResultSchema>;

/** What a zip request would contain, answered by `GET .../files/zip?check=1`. */
export const filesZipPlanSchema = z.object({
  files: z.number(),
  bytes: z.number(),
  /** Google documents left out because they have no downloadable bytes. */
  skippedDocs: z.number(),
  zipName: z.string(),
});
export type FilesZipPlan = z.infer<typeof filesZipPlanSchema>;
