import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
} from "@nestjs/common";
import { and, eq, isNull } from "drizzle-orm";
import { driveFileSongLinks, gigs, songs, type Database } from "@greenroom/db";
import {
  FILES_ERROR_CODES,
  MEDIA_ERROR_CODES,
  type MoveFilesResult,
} from "@greenroom/shared";
import { DRIZZLE } from "../db/db.constants.js";
import { DRIVE_FOLDER_MIME, type DriveFile } from "../integrations/index.js";
import {
  DriveStructureService,
  type DriveContext,
  type DriveLookupMemo,
} from "../media/drive-structure.service.js";
import {
  attachFolderFiles,
  detachMovedFile,
  lockDrivePoll,
} from "../media/folder-song-links.js";

/** Moves Files entries between folders of the Files root through the Drive adapter. */
@Injectable()
export class FilesMoveService {
  private readonly log = new Logger(FilesMoveService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly structure: DriveStructureService,
  ) {}

  /**
   * Validates every item and the destination before the first Drive call, then moves
   * them one by one (not atomic: a Drive failure part way leaves earlier items moved).
   */
  async move(
    bandId: string,
    ids: string[],
    folderId: string,
  ): Promise<MoveFilesResult> {
    const ctx = await this.structure.requireContext(bandId);
    const memo: DriveLookupMemo = new Map();
    const unique = [...new Set(ids)];
    const rootId = ctx.rootFolderId;
    const [chains, destChain, gigFolders] = await Promise.all([
      Promise.all(
        unique.map((id) =>
          this.structure.ancestry(
            ctx.token,
            id === "root" ? rootId : id,
            rootId,
            memo,
          ),
        ),
      ),
      this.structure.ancestry(
        ctx.token,
        folderId === "root" ? rootId : folderId,
        rootId,
        memo,
      ),
      this.gigFolderIds(bandId),
    ]);
    if (chains.some((c) => !c)) throw new NotFoundException("File not found");
    const items = chains as DriveFile[][];
    const dest = this.checkDestination(ctx, destChain, gigFolders);
    const blocked = new Set([rootId, ctx.gigsFolderId, ctx.photosFolderId]);

    for (const chain of items) {
      const item = chain[0]!;
      if (blocked.has(item.id) || gigFolders.has(item.id)) {
        throw new ConflictException({
          code: FILES_ERROR_CODES.moveProtected,
          message:
            "Gig folders, the gigs folder, and Profile photos cannot be moved",
        });
      }
      if (destChain!.some((c) => c.id === item.id)) {
        throw new UnprocessableEntityException({
          code: FILES_ERROR_CODES.moveInvalidTarget,
          message: "A folder cannot be moved into itself or its subfolders",
        });
      }
      if (chain.slice(1).some((c) => gigFolders.has(c.id))) {
        throw new UnprocessableEntityException({
          code: FILES_ERROR_CODES.useGigMedia,
          message: "Move gig media from the gig's media page",
        });
      }
    }

    const toMove = items
      .map((c) => c[0]!)
      .filter((f) => f.parentId !== dest.id);
    const moved: DriveFile[] = [];
    for (const item of toMove) {
      const res = await this.structure.callDrive(`move fileId=${item.id}`, () =>
        this.structure.drive.move(ctx.token, item.id, dest.id),
      );
      if (res.status === "not-found")
        throw new NotFoundException("File not found");
      moved.push(res.file);
    }
    await this.syncSongLinks(bandId, dest.id, moved);
    return { moved: moved.length, unchanged: items.length - moved.length };
  }

  /** The destination folder: a live folder under the root that is not a gig folder, the gigs root, or Profile photos. */
  private checkDestination(
    ctx: DriveContext,
    chain: DriveFile[] | null,
    gigFolders: Set<string>,
  ): DriveFile {
    const dest = chain?.[0];
    if (!chain || !dest) {
      throw new UnprocessableEntityException({
        code: FILES_ERROR_CODES.outsideRoot,
        message: "The destination must be inside the Files root",
      });
    }
    if (dest.mimeType !== DRIVE_FOLDER_MIME) {
      throw new UnprocessableEntityException({
        code: MEDIA_ERROR_CODES.notAFolder,
        message: "The destination is not a folder",
      });
    }
    if (chain.some((c) => gigFolders.has(c.id))) {
      throw new UnprocessableEntityException({
        code: FILES_ERROR_CODES.useGigMedia,
        message: "Move into a gig folder from the gig's media page",
      });
    }
    if (dest.id === ctx.gigsFolderId || dest.id === ctx.photosFolderId) {
      throw new UnprocessableEntityException({
        code: FILES_ERROR_CODES.moveInvalidTarget,
        message: "Files cannot be moved into the gigs folder or Profile photos",
      });
    }
    return dest;
  }

  private async gigFolderIds(bandId: string): Promise<Set<string>> {
    const rows = await this.db
      .select({ folder: gigs.driveFolderId })
      .from(gigs)
      .where(and(eq(gigs.bandId, bandId), isNull(gigs.deletedAt)));
    return new Set(rows.flatMap((r) => (r.folder ? [r.folder] : [])));
  }

  /**
   * Applies the poller's rules to the moved files right away under its lock: auto links from
   * the old folder drop and the destination folder's songs attach. Manual links are untouched.
   * A failure here is logged; the poller reaches the same state from the Drive changes.
   */
  private async syncSongLinks(
    bandId: string,
    destId: string,
    moved: DriveFile[],
  ): Promise<void> {
    const files = moved.filter((f) => f.mimeType !== DRIVE_FOLDER_MIME);
    if (!files.length) return;
    try {
      await this.db.transaction(async (tx) => {
        await lockDrivePoll(tx, bandId);
        const linked = await tx
          .select({ songId: driveFileSongLinks.songId })
          .from(driveFileSongLinks)
          .innerJoin(songs, eq(songs.id, driveFileSongLinks.songId))
          .where(
            and(
              eq(driveFileSongLinks.bandId, bandId),
              eq(driveFileSongLinks.driveFileId, destId),
              eq(driveFileSongLinks.isFolder, true),
              isNull(songs.deletedAt),
            ),
          );
        for (const f of files) await detachMovedFile(tx, bandId, f);
        if (linked.length)
          await attachFolderFiles(
            tx,
            bandId,
            destId,
            linked.map((l) => l.songId),
            files,
          );
      });
    } catch (err) {
      this.log.warn(
        `song link sync after move failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
}
