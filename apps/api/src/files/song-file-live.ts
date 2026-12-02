import type { DriveFile } from "../integrations/index.js";

export interface LiveLookup {
  /** Chain from the file up to the Files root, or null when missing, trashed or outside it. */
  ancestry(fileId: string): Promise<DriveFile[] | null>;
  listChildren(folderId: string): Promise<DriveFile[]>;
}

export interface LinkRef {
  driveFileId: string;
  sourceFolderId: string | null;
}

/**
 * Live Drive file per linked file id (null when missing, trashed or outside the
 * Files root). Auto links share one verified listing per source folder; any link
 * the listing does not confirm, and every hand link, takes the per-file ancestry
 * check, so each availability decision matches that check exactly.
 */
export async function resolveLiveFiles(
  links: LinkRef[],
  lookup: LiveLookup,
  onListingError: (folderId: string, err: unknown) => void = () => undefined,
): Promise<Map<string, DriveFile | null>> {
  const sources = new Set<string>();
  for (const l of links) if (l.sourceFolderId) sources.add(l.sourceFolderId);
  const listed = new Map<string, Map<string, DriveFile>>();
  await Promise.all(
    [...sources].map(async (folderId) => {
      try {
        if (!(await lookup.ancestry(folderId))) return;
        const children = await lookup.listChildren(folderId);
        listed.set(
          folderId,
          new Map(
            children
              .filter((c) => c.parentId === folderId && !c.trashed)
              .map((c) => [c.id, c]),
          ),
        );
      } catch (err) {
        // A failed listing falls back to the per-file checks below.
        onListingError(folderId, err);
      }
    }),
  );
  const live = new Map<string, DriveFile | null>();
  await Promise.all(
    links.map(async (l) => {
      const hit = l.sourceFolderId
        ? listed.get(l.sourceFolderId)?.get(l.driveFileId)
        : undefined;
      live.set(
        l.driveFileId,
        hit ?? (await lookup.ancestry(l.driveFileId))?.[0] ?? null,
      );
    }),
  );
  return live;
}
