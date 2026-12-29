import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnprocessableEntityException,
  type OnModuleInit,
} from "@nestjs/common";
import {
  and,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  lt,
  ne,
  type SQL,
} from "drizzle-orm";
import {
  driveFileSongLinks,
  gigs,
  mediaFolders,
  mediaItems,
  songs,
  uploadSessions,
  type Database,
} from "@greenroom/db";
import {
  FILES_ERROR_CODES,
  MAX_UPLOAD_FILE_BYTES,
  UPLOAD_CHUNK_BYTES,
  UPLOAD_ERROR_CODES,
  memberUploadTypeAllowed,
  type CreateFilesUpload,
  type CreateUpload,
  type MediaItem,
  type PatchUpload,
  type UploadSession,
} from "@greenroom/shared";
import { DRIZZLE } from "../db/db.constants.js";
import {
  DRIVE_FOLDER_MIME,
  isTransientDriveError,
  type DriveFile,
} from "../integrations/index.js";
import { JobsService } from "../jobs/index.js";
import {
  DriveStructureService,
  driveUnavailable,
  type DriveContext,
} from "./drive-structure.service.js";
import { HeicConversionService } from "./heic-conversion.service.js";
import { heicMime, isHeic } from "./heic-util.js";
import { toItemDto } from "./media-util.js";
import { MediaService } from "./media.service.js";
import { clock } from "../clock/clock.js";

export const UPLOAD_CLEANUP_QUEUE = "upload-sessions-cleanup";
const STALE_MS = 7 * 24 * 60 * 60 * 1000;
const CHUNK_ALIGN = 256 * 1024;

type SessionRow = typeof uploadSessions.$inferSelect;

/** Who an upload belongs to: a signed-in member or a public upload link. */
export interface UploadOwner {
  userId?: string;
  linkId?: string;
}

export interface UploadActor extends UploadOwner {
  bandId: string;
  gigId: string;
}

/** Per-caller restrictions; the member defaults apply when omitted. */
export interface UploadLimits {
  maxFileBytes?: number;
  allowMime?: (mime: string) => boolean;
  /** Link uploads always land in Unsorted. */
  unsortedOnly?: boolean;
}

export interface ChunkRange {
  start: number;
  end: number;
  total: number;
}

/** Brokers browser uploads into Drive resumable sessions and tracks progress. */
@Injectable()
export class UploadsService implements OnModuleInit {
  private readonly log = new Logger(UploadsService.name);
  private locks = new Map<string, Promise<unknown>>();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly structure: DriveStructureService,
    private readonly media: MediaService,
    private readonly jobs: JobsService,
    private readonly heic: HeicConversionService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.register(
      UPLOAD_CLEANUP_QUEUE,
      async () => void (await this.cleanup()),
      {
        queue: { retryLimit: 0, policy: "singleton" },
      },
    );
    await (
      await this.jobs.start()
    ).schedule(UPLOAD_CLEANUP_QUEUE, "17 4 * * *");
  }

  /** Marks sessions untouched for 7 days as failed. Returns the count. */
  async cleanup(now = clock.date()): Promise<number> {
    const rows = await this.db
      .update(uploadSessions)
      .set({ status: "failed" })
      .where(
        and(
          inArray(uploadSessions.status, ["pending", "uploading"]),
          lt(uploadSessions.updatedAt, new Date(now.getTime() - STALE_MS)),
        ),
      )
      .returning({ id: uploadSessions.id });
    if (rows.length) this.log.log(`Marked ${rows.length} stale uploads failed`);
    return rows.length;
  }

  // ---- create / resume ----

  async create(
    actor: UploadActor,
    input: CreateUpload,
    limits: UploadLimits = {},
  ): Promise<UploadSession> {
    const maxBytes = limits.maxFileBytes ?? MAX_UPLOAD_FILE_BYTES;
    const allow = limits.allowMime ?? memberUploadTypeAllowed;
    // A HEIC with no usable type is checked as image/heic against the allowlist.
    const allowed =
      allow(input.mimeType) ||
      (isHeic(input.mimeType, input.fileName) &&
        allow(heicMime(input.mimeType, input.fileName)));
    if (!allowed) {
      throw new UnprocessableEntityException({
        code: UPLOAD_ERROR_CODES.typeNotAllowed,
        message: "This file type can't be uploaded",
      });
    }
    if (input.totalBytes > maxBytes) {
      throw new UnprocessableEntityException({
        code: UPLOAD_ERROR_CODES.tooLarge,
        message: "File is too large",
      });
    }
    await this.structure.loadGig(actor.bandId, actor.gigId);
    const ctx = await this.structure.requireContext(actor.bandId);
    const folderId = limits.unsortedOnly ? null : input.folderId;
    if (folderId) await this.requireFolder(actor.bandId, actor.gigId, folderId);
    const songId = limits.unsortedOnly ? null : (input.songId ?? null);
    if (songId) await this.requireSong(actor.bandId, songId);

    const key = `create:${actor.gigId}:${actor.userId ?? actor.linkId}:${input.fingerprint}`;
    return this.locked(key, async () => {
      const existing = await this.findExisting(actor, input.fingerprint);
      if (existing) {
        const resumed = await this.locked(existing.id, () =>
          this.resume(existing, ctx),
        );
        if (resumed) return resumed;
      }
      const parent = await this.parentFor(ctx, actor.gigId, folderId);
      const { sessionUri } = await this.structure.drive.startResumableUpload(
        ctx.token,
        {
          name: input.fileName,
          parentId: parent,
          mimeType: input.mimeType,
          totalSize: input.totalBytes,
        },
      );
      const [row] = await this.db
        .insert(uploadSessions)
        .values({
          bandId: actor.bandId,
          gigId: actor.gigId,
          folderId,
          songId,
          uploadedByUserId: actor.userId ?? null,
          uploadedViaLinkId: actor.linkId ?? null,
          fileName: input.fileName,
          mimeType: input.mimeType,
          fileFingerprint: input.fingerprint,
          driveSessionUrl: sessionUri,
          driveParentId: parent,
          totalBytes: input.totalBytes,
          status: "pending",
        })
        .returning();
      return this.dto(row!);
    });
  }

  /** Starts or resumes an upload into a Drive folder under the Files root (no gig). */
  async createInFolder(
    bandId: string,
    userId: string,
    input: CreateFilesUpload,
  ): Promise<UploadSession> {
    if (input.totalBytes > MAX_UPLOAD_FILE_BYTES) {
      throw new UnprocessableEntityException({
        code: UPLOAD_ERROR_CODES.tooLarge,
        message: "File is too large",
      });
    }
    const ctx = await this.structure.requireContext(bandId);
    const target = await this.requireFilesTarget(ctx, input.folderId);
    const actor: UploadOwner = { userId };
    const key = `create:files:${target}:${userId}:${input.fingerprint}`;
    return this.locked(key, async () => {
      const existing = await this.findByScope(
        actor,
        input.fingerprint,
        and(
          eq(uploadSessions.bandId, bandId),
          isNull(uploadSessions.gigId),
          eq(uploadSessions.targetDriveFolderId, target),
        )!,
      );
      if (existing) {
        const resumed = await this.locked(existing.id, () =>
          this.resume(existing, ctx),
        );
        if (resumed) return resumed;
      }
      const { sessionUri } = await this.structure.drive.startResumableUpload(
        ctx.token,
        {
          name: input.fileName,
          parentId: target,
          mimeType: input.mimeType,
          totalSize: input.totalBytes,
        },
      );
      const [row] = await this.db
        .insert(uploadSessions)
        .values({
          bandId,
          gigId: null,
          targetDriveFolderId: target,
          uploadedByUserId: userId,
          fileName: input.fileName,
          mimeType: input.mimeType,
          fileFingerprint: input.fingerprint,
          driveSessionUrl: sessionUri,
          driveParentId: target,
          totalBytes: input.totalBytes,
          status: "pending",
        })
        .returning();
      return this.dto(row!);
    });
  }

  /** Resolves the Drive folder id: 404 outside the Files root, 422 at or under a gig folder. */
  private async requireFilesTarget(
    ctx: DriveContext,
    folderId: string,
  ): Promise<string> {
    const id = folderId === "root" ? ctx.rootFolderId : folderId;
    const chain = await this.structure.ancestry(
      ctx.token,
      id,
      ctx.rootFolderId,
    );
    if (!chain || chain[0]!.mimeType !== DRIVE_FOLDER_MIME)
      throw new NotFoundException("Folder not found");
    const rows = await this.db
      .select({ folder: gigs.driveFolderId })
      .from(gigs)
      .where(and(eq(gigs.bandId, ctx.bandId), isNull(gigs.deletedAt)));
    const gigFolders = new Set(rows.map((r) => r.folder));
    if (chain.some((f) => gigFolders.has(f.id))) {
      throw new UnprocessableEntityException({
        code: FILES_ERROR_CODES.useGigMedia,
        message: "Upload into a gig folder from the gig's media page",
      });
    }
    return id;
  }

  private async findExisting(
    actor: UploadActor,
    fingerprint: string,
  ): Promise<SessionRow | null> {
    return this.findByScope(
      actor,
      fingerprint,
      eq(uploadSessions.gigId, actor.gigId),
    );
  }

  private async findByScope(
    actor: UploadOwner,
    fingerprint: string,
    scope: SQL,
  ): Promise<SessionRow | null> {
    const [row] = await this.db
      .select()
      .from(uploadSessions)
      .where(
        and(
          scope,
          eq(uploadSessions.fileFingerprint, fingerprint),
          ne(uploadSessions.status, "cancelled"),
          actor.userId
            ? eq(uploadSessions.uploadedByUserId, actor.userId)
            : eq(uploadSessions.uploadedViaLinkId, actor.linkId ?? ""),
        ),
      )
      .orderBy(desc(uploadSessions.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** Returns the session to hand back, or null when a fresh one must start. */
  private async resume(
    row: SessionRow,
    ctx: DriveContext,
  ): Promise<UploadSession | null> {
    if (row.status === "complete" && !row.gigId) {
      if (await this.liveDriveFile(row, ctx)) return this.dto(row);
      await this.cancelRow(row.id);
      return null;
    }
    if (row.status === "complete") {
      const item = await this.liveItem(row);
      if (item) return this.dto(row, toItemDto(item));
      await this.cancelRow(row.id);
      return null;
    }
    const synced = await this.reconcile(row, ctx);
    return this.dto(synced.row, synced.item);
  }

  private async cancelRow(id: string): Promise<void> {
    await this.db
      .update(uploadSessions)
      .set({ status: "cancelled" })
      .where(eq(uploadSessions.id, id));
  }

  /**
   * True while the completed Files upload's Drive file exists and is not trashed.
   * A transient Drive failure is a 503, so the session is never cancelled for it.
   */
  private async liveDriveFile(
    row: SessionRow,
    ctx: DriveContext,
  ): Promise<boolean> {
    if (!row.driveFileId) return false;
    const res = await this.structure.drive
      .getFile(ctx.token, row.driveFileId)
      .catch((err: unknown) => {
        this.log.warn(
          `drive file check failed session=${row.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
        if (isTransientDriveError(err)) throw driveUnavailable();
        return null;
      });
    return res?.status === "ok" && !res.file.trashed;
  }

  private async liveItem(row: SessionRow) {
    if (!row.mediaItemId) return null;
    const [item] = await this.db
      .select()
      .from(mediaItems)
      .where(
        and(
          eq(mediaItems.id, row.mediaItemId),
          isNull(mediaItems.deletedAt),
          isNull(mediaItems.trashedAt),
          eq(mediaItems.missing, false),
        ),
      );
    return item ?? null;
  }

  /** Asks Drive for the authoritative offset; restarts the Drive session if it is gone. */
  private async reconcile(
    row: SessionRow,
    ctx: DriveContext,
  ): Promise<{ row: SessionRow; item?: MediaItem }> {
    if (!row.driveSessionUrl) return { row: await this.restartDrive(row, ctx) };
    const status = await this.structure.drive.getUploadStatus(
      ctx.token,
      row.driveSessionUrl,
      row.totalBytes,
    );
    if (status.status === "session-not-found")
      return { row: await this.restartDrive(row, ctx) };
    if (status.status === "complete")
      return this.finalize(row, ctx, status.file);
    return {
      row: await this.setProgress(row.id, status.receivedBytes),
    };
  }

  private async restartDrive(
    row: SessionRow,
    ctx: DriveContext,
  ): Promise<SessionRow> {
    const parent = await this.parentOf(ctx, row);
    const { sessionUri } = await this.structure.drive.startResumableUpload(
      ctx.token,
      {
        name: row.fileName,
        parentId: parent,
        mimeType: row.mimeType ?? "application/octet-stream",
        totalSize: row.totalBytes,
      },
    );
    const [updated] = await this.db
      .update(uploadSessions)
      .set({
        driveSessionUrl: sessionUri,
        driveParentId: parent,
        bytesReceived: 0,
        status: "pending",
      })
      .where(eq(uploadSessions.id, row.id))
      .returning();
    return updated!;
  }

  private async setProgress(id: string, bytes: number): Promise<SessionRow> {
    const [row] = await this.db
      .update(uploadSessions)
      .set({
        bytesReceived: bytes,
        status: bytes > 0 ? "uploading" : "pending",
      })
      .where(eq(uploadSessions.id, id))
      .returning();
    return row!;
  }

  // ---- chunks ----

  async chunk(
    bandId: string,
    sessionId: string,
    owner: UploadOwner,
    range: ChunkRange,
    data: Buffer,
  ): Promise<UploadSession> {
    return this.locked(sessionId, async () => {
      const row = await this.owned(bandId, sessionId, owner);
      if (row.status === "complete") return this.dto(row);
      if (row.status === "cancelled") throw this.notActive();
      this.validateChunk(row, range, data);
      const ctx = await this.structure.requireContext(bandId);
      let res;
      try {
        res = await this.structure.drive.uploadChunk(
          ctx.token,
          row.driveSessionUrl ?? "",
          { start: range.start, end: range.end, total: range.total, data },
        );
      } catch (err) {
        return this.afterDriveError(row, ctx, err);
      }
      switch (res.status) {
        case "incomplete":
          return this.dto(await this.setProgress(row.id, res.receivedBytes));
        case "complete": {
          const done = await this.finalize(row, ctx, res.file);
          return this.dto(done.row, done.item);
        }
        case "offset-mismatch": {
          const synced = await this.setProgress(row.id, res.receivedBytes);
          throw this.mismatch(synced.bytesReceived);
        }
        case "session-not-found": {
          const fresh = await this.restartDrive(row, ctx);
          throw this.mismatch(fresh.bytesReceived);
        }
      }
    });
  }

  private validateChunk(row: SessionRow, r: ChunkRange, data: Buffer): void {
    const bad = (message: string) =>
      new UnprocessableEntityException({
        code: UPLOAD_ERROR_CODES.badChunk,
        message,
      });
    if (r.total !== row.totalBytes) throw bad("Total size does not match");
    if (r.start < 0 || r.end < r.start || r.end >= r.total)
      throw bad("Invalid byte range");
    if (data.length !== r.end - r.start + 1)
      throw bad("Body length does not match Content-Range");
    if (r.end + 1 < r.total && data.length % CHUNK_ALIGN !== 0)
      throw bad("Chunks must be a multiple of 256 KiB except the last");
  }

  /** After a failed Drive call, re-sync the offset and tell the client where to resume. */
  private async afterDriveError(
    row: SessionRow,
    ctx: DriveContext,
    err: unknown,
  ): Promise<UploadSession> {
    this.log.warn(`Drive chunk failed for ${row.id}: ${String(err)}`);
    let bytes = row.bytesReceived;
    try {
      const synced = await this.reconcile(row, ctx);
      if (synced.item) return this.dto(synced.row, synced.item);
      bytes = synced.row.bytesReceived;
    } catch (inner) {
      this.log.warn(`Drive status failed for ${row.id}: ${String(inner)}`);
    }
    throw new BadGatewayException({
      code: UPLOAD_ERROR_CODES.driveError,
      message: "Google Drive interrupted the upload; resume from bytesReceived",
      bytesReceived: bytes,
    });
  }

  private mismatch(bytesReceived: number) {
    return new ConflictException({
      code: UPLOAD_ERROR_CODES.offsetMismatch,
      message: "Upload offset mismatch",
      bytesReceived,
    });
  }

  private notActive() {
    return new ConflictException({
      code: UPLOAD_ERROR_CODES.notActive,
      message: "Upload was cancelled",
    });
  }

  // ---- completion ----

  /** Creates the media item from the session's current choices. Runs under the session lock. */
  private async finalize(
    start: SessionRow,
    ctx: DriveContext,
    file: DriveFile,
  ): Promise<{ row: SessionRow; item?: MediaItem }> {
    if (!start.gigId) return this.finalizeFile(start, ctx, file);
    const [row] = await this.db
      .select()
      .from(uploadSessions)
      .where(eq(uploadSessions.id, start.id));
    const s = row!;
    if (s.status === "complete") {
      const existing = s.mediaItemId ? await this.liveItem(s) : null;
      if (existing) return { row: s, item: toItemDto(existing) };
    }
    const parent = await this.parentOf(ctx, s);
    const { stored, name, converted } = await this.settleDriveFile(
      ctx,
      s,
      file,
      parent,
    );
    let songId = s.songId;
    if (songId) {
      const [song] = await this.db
        .select({ id: songs.id })
        .from(songs)
        .where(and(eq(songs.id, songId), eq(songs.bandId, s.bandId)));
      if (!song) songId = null;
    }
    const values = {
      bandId: s.bandId,
      gigId: s.gigId!,
      folderId: s.folderId,
      driveFileId: file.id,
      name,
      mimeType: heicMime(stored.mimeType, name),
      sizeBytes: stored.size,
      thumbnailUrl: stored.thumbnailLink,
      uploadedByUserId: s.uploadedByUserId,
      uploadedViaLinkId: s.uploadedViaLinkId,
      nameCustomized: s.nameCustomized,
    };
    const [inserted] = await this.db
      .insert(mediaItems)
      .values(values)
      .onConflictDoUpdate({
        target: [mediaItems.bandId, mediaItems.driveFileId],
        set: {
          ...values,
          missing: false,
          trashedAt: null,
          deletedAt: null,
        },
      })
      .returning();
    let item = toItemDto(inserted!);
    if (songId) {
      const linked = await this.media.linkSong(
        s.bandId,
        [inserted!.id],
        songId,
      );
      item = linked[0] ?? item;
    }
    const [done] = await this.db
      .update(uploadSessions)
      .set({
        status: "complete",
        bytesReceived: s.totalBytes,
        mediaItemId: inserted!.id,
        driveFileId: file.id,
        songId,
        ...(converted ? { fileName: name, mimeType: stored.mimeType } : {}),
      })
      .where(eq(uploadSessions.id, s.id))
      .returning();
    return { row: done!, item };
  }

  /**
   * Moves and renames the finished Drive file to the session's choices and
   * converts a HEIC. A HEIC session reads the live file first: a retry after
   * an earlier attempt converted it finds the JPEG, which is left as it is.
   * `converted` is true when the stored file is the JPEG, now or before.
   */
  private async settleDriveFile(
    ctx: DriveContext,
    s: SessionRow,
    file: DriveFile,
    parent: string,
  ): Promise<{ stored: DriveFile; name: string; converted: boolean }> {
    const drive = this.structure.drive;
    let cur = file;
    if (isHeic(s.mimeType, s.fileName)) {
      const live = await this.structure.lookupFile(ctx.token, file.id);
      if (live.status === "ok" && !live.file.trashed) cur = live.file;
    }
    const alreadyJpeg =
      isHeic(s.mimeType, s.fileName) && !isHeic(cur.mimeType, cur.name);
    if (cur.parentId !== parent) await drive.move(ctx.token, cur.id, parent);
    if (alreadyJpeg) return { stored: cur, name: cur.name, converted: true };
    if (cur.name !== s.fileName)
      await drive.rename(ctx.token, cur.id, s.fileName);
    const conv = await this.heic.convert(ctx.token, cur, s.fileName);
    return conv.converted
      ? { stored: conv.file, name: conv.file.name, converted: true }
      : { stored: cur, name: s.fileName, converted: false };
  }

  /**
   * Completes a Files upload: the Drive file is the result, no media item exists.
   * `complete` is the last write, so a failure before it leaves a session a retry finishes.
   */
  private async finalizeFile(
    start: SessionRow,
    ctx: DriveContext,
    file: DriveFile,
  ): Promise<{ row: SessionRow }> {
    const [current] = await this.db
      .select()
      .from(uploadSessions)
      .where(eq(uploadSessions.id, start.id));
    const s = current!;
    if (s.status === "complete") return { row: s };
    const { stored, name, converted } = await this.settleDriveFile(
      ctx,
      s,
      file,
      s.targetDriveFolderId!,
    );
    const totalBytes = converted ? stored.size : s.totalBytes;
    const mimeType = heicMime(stored.mimeType, name);
    // The link is an upsert, so a failure here leaves the session retryable.
    await this.linkFileSong(
      s.bandId,
      file.id,
      s.songId,
      converted ? name : s.fileName,
      mimeType,
    );
    const [done] = await this.db
      .update(uploadSessions)
      .set({
        status: "complete",
        totalBytes,
        bytesReceived: totalBytes,
        driveFileId: file.id,
        mimeType,
        ...(converted ? { fileName: name } : {}),
      })
      .where(eq(uploadSessions.id, s.id))
      .returning();
    return { row: done! };
  }

  // ---- reads and edits ----

  async get(
    bandId: string,
    sessionId: string,
    owner: UploadOwner,
  ): Promise<UploadSession> {
    return this.dto(await this.owned(bandId, sessionId, owner));
  }

  async listMine(
    bandId: string,
    gigId: string,
    userId: string,
  ): Promise<UploadSession[]> {
    await this.structure.loadGig(bandId, gigId);
    const rows = await this.db
      .select()
      .from(uploadSessions)
      .where(
        and(
          eq(uploadSessions.bandId, bandId),
          eq(uploadSessions.gigId, gigId),
          eq(uploadSessions.uploadedByUserId, userId),
          ne(uploadSessions.status, "cancelled"),
          gt(uploadSessions.createdAt, new Date(clock.now() - STALE_MS)),
        ),
      )
      .orderBy(desc(uploadSessions.createdAt), desc(uploadSessions.id));
    return this.dtos(rows);
  }

  async listMineFiles(
    bandId: string,
    userId: string,
  ): Promise<UploadSession[]> {
    const rows = await this.db
      .select()
      .from(uploadSessions)
      .where(
        and(
          eq(uploadSessions.bandId, bandId),
          isNull(uploadSessions.gigId),
          eq(uploadSessions.uploadedByUserId, userId),
          ne(uploadSessions.status, "cancelled"),
          gt(uploadSessions.createdAt, new Date(clock.now() - STALE_MS)),
        ),
      )
      .orderBy(desc(uploadSessions.createdAt), desc(uploadSessions.id));
    return this.dtos(rows);
  }

  patch(
    bandId: string,
    sessionId: string,
    owner: UploadOwner,
    patch: PatchUpload,
  ): Promise<UploadSession> {
    return this.locked(sessionId, async () => {
      const row = await this.owned(bandId, sessionId, owner);
      return this.dto(await this.applyPatch(row, patch));
    });
  }

  async bulkPatch(
    bandId: string,
    owner: UploadOwner,
    ids: string[],
    patch: {
      folderId?: string | null;
      songId?: string | null;
      driveFolderId?: string;
    },
  ): Promise<UploadSession[]> {
    const unique = [...new Set(ids)];
    const rows = await this.db
      .select()
      .from(uploadSessions)
      .where(
        and(
          inArray(uploadSessions.id, unique),
          eq(uploadSessions.bandId, bandId),
        ),
      );
    const mine = rows.filter((r) => this.isOwner(r, owner));
    if (mine.length !== unique.length)
      throw new NotFoundException("Upload not found");
    const out: UploadSession[] = [];
    for (const r of mine) {
      out.push(await this.patch(bandId, r.id, owner, patch as PatchUpload));
    }
    return out;
  }

  private async applyPatch(
    row: SessionRow,
    patch: PatchUpload,
  ): Promise<SessionRow> {
    if (row.status === "cancelled") throw this.notActive();
    if (!row.gigId) return this.applyFilesPatch(row, patch);
    if (patch.driveFolderId !== undefined) {
      throw new UnprocessableEntityException({
        code: FILES_ERROR_CODES.useGigMedia,
        message: "Gig uploads use media folders, not Drive folders",
      });
    }
    if (patch.folderId)
      await this.requireFolder(row.bandId, row.gigId, patch.folderId);
    if (patch.songId) await this.requireSong(row.bandId, patch.songId);
    if (row.status === "complete" && row.mediaItemId) {
      const id = row.mediaItemId;
      if (patch.fileName !== undefined)
        await this.media.renameItem(row.bandId, id, patch.fileName);
      if (patch.folderId !== undefined)
        await this.media.moveItems(row.bandId, [id], patch.folderId);
      if (patch.songId !== undefined)
        await this.media.linkSong(row.bandId, [id], patch.songId);
    }
    const set: Partial<typeof uploadSessions.$inferInsert> = {};
    if (patch.folderId !== undefined) set.folderId = patch.folderId;
    if (patch.songId !== undefined) set.songId = patch.songId;
    if (patch.fileName !== undefined) {
      set.fileName = patch.fileName;
      set.nameCustomized = true;
    }
    const [updated] = await this.db
      .update(uploadSessions)
      .set(set)
      .where(eq(uploadSessions.id, row.id))
      .returning();
    return updated!;
  }

  /**
   * Files sessions take a rename, a Drive folder and a song; media folders are gig-only.
   * The row is written before Drive, and a failed Drive step restores the row.
   */
  private async applyFilesPatch(
    row: SessionRow,
    patch: PatchUpload,
  ): Promise<SessionRow> {
    if (patch.folderId !== undefined) {
      throw new UnprocessableEntityException({
        code: FILES_ERROR_CODES.useGigMedia,
        message: "Files uploads use Drive folders, not media folders",
      });
    }
    const done = row.status === "complete" && !!row.driveFileId;
    const ctx =
      done || patch.driveFolderId !== undefined
        ? await this.structure.requireContext(row.bandId)
        : null;
    const set: Partial<typeof uploadSessions.$inferInsert> = {};
    const target =
      ctx && patch.driveFolderId !== undefined
        ? await this.requireFilesTarget(ctx, patch.driveFolderId)
        : undefined;
    if (patch.songId) await this.requireSong(row.bandId, patch.songId, true);
    if (target !== undefined && target !== row.targetDriveFolderId) {
      set.targetDriveFolderId = target;
    }
    if (patch.fileName !== undefined) {
      set.fileName = patch.fileName;
      set.nameCustomized = true;
    }
    if (patch.songId !== undefined && patch.songId !== row.songId) {
      set.songId = patch.songId;
    }
    if (Object.keys(set).length === 0) return row;
    const [updated] = await this.db
      .update(uploadSessions)
      .set(set)
      .where(eq(uploadSessions.id, row.id))
      .returning();
    if (ctx && done) {
      const fileId = row.driveFileId!;
      try {
        if (target !== undefined && set.targetDriveFolderId !== undefined) {
          await this.structure.drive.move(ctx.token, fileId, target);
        }
        if (patch.fileName !== undefined) {
          await this.structure.drive.rename(ctx.token, fileId, patch.fileName);
          await this.db
            .update(driveFileSongLinks)
            .set({ name: patch.fileName })
            .where(
              and(
                eq(driveFileSongLinks.bandId, row.bandId),
                eq(driveFileSongLinks.driveFileId, fileId),
              ),
            );
        }
        if (set.songId !== undefined) {
          await this.unlinkFileSong(row.bandId, fileId, row.songId);
          await this.linkFileSong(
            row.bandId,
            fileId,
            patch.songId ?? null,
            patch.fileName ?? row.fileName,
            row.mimeType,
          );
        }
      } catch (err) {
        await this.restoreFilesRow(row);
        throw err;
      }
    }
    return updated!;
  }

  /** Adds one hand-made song link (source_folder_id null) without touching the file's other links. */
  private async linkFileSong(
    bandId: string,
    driveFileId: string,
    songId: string | null,
    name: string,
    mimeType: string | null,
  ): Promise<void> {
    if (!songId) return;
    const [song] = await this.db
      .select({ id: songs.id })
      .from(songs)
      .where(
        and(
          eq(songs.id, songId),
          eq(songs.bandId, bandId),
          isNull(songs.deletedAt),
        ),
      );
    if (!song) return;
    await this.db
      .insert(driveFileSongLinks)
      .values({ bandId, songId, driveFileId, name, mimeType })
      .onConflictDoUpdate({
        target: [
          driveFileSongLinks.bandId,
          driveFileSongLinks.songId,
          driveFileSongLinks.driveFileId,
        ],
        set: { name, mimeType, sourceFolderId: null },
      });
  }

  /** Removes only the hand-made link for one song. */
  private async unlinkFileSong(
    bandId: string,
    driveFileId: string,
    songId: string | null,
  ): Promise<void> {
    if (!songId) return;
    await this.db
      .delete(driveFileSongLinks)
      .where(
        and(
          eq(driveFileSongLinks.bandId, bandId),
          eq(driveFileSongLinks.driveFileId, driveFileId),
          eq(driveFileSongLinks.songId, songId),
          isNull(driveFileSongLinks.sourceFolderId),
        ),
      );
  }

  /** Puts the row's previous Drive-facing fields back after a failed Drive step; if that fails too, a retry of the patch converges both. */
  private async restoreFilesRow(row: SessionRow): Promise<void> {
    try {
      await this.db
        .update(uploadSessions)
        .set({
          fileName: row.fileName,
          nameCustomized: row.nameCustomized,
          targetDriveFolderId: row.targetDriveFolderId,
          songId: row.songId,
        })
        .where(eq(uploadSessions.id, row.id));
    } catch (err) {
      this.log.warn(`Row restore failed for ${row.id}: ${String(err)}`);
    }
  }

  cancel(
    bandId: string,
    sessionId: string,
    owner: UploadOwner,
  ): Promise<UploadSession> {
    return this.locked(sessionId, async () => {
      const row = await this.owned(bandId, sessionId, owner);
      if (row.status === "complete") throw this.notActive();
      // The Drive session is abandoned; it expires on Google's side.
      const [updated] = await this.db
        .update(uploadSessions)
        .set({ status: "cancelled", driveSessionUrl: null })
        .where(eq(uploadSessions.id, row.id))
        .returning();
      return this.dto(updated!);
    });
  }

  // ---- helpers ----

  private isOwner(row: SessionRow, owner: UploadOwner): boolean {
    if (owner.userId) return row.uploadedByUserId === owner.userId;
    if (owner.linkId) return row.uploadedViaLinkId === owner.linkId;
    return false;
  }

  private async owned(
    bandId: string,
    sessionId: string,
    owner: UploadOwner,
  ): Promise<SessionRow> {
    const [row] = await this.db
      .select()
      .from(uploadSessions)
      .where(
        and(
          eq(uploadSessions.id, sessionId),
          eq(uploadSessions.bandId, bandId),
        ),
      );
    if (!row || !this.isOwner(row, owner))
      throw new NotFoundException("Upload not found");
    return row;
  }

  private async requireFolder(
    bandId: string,
    gigId: string,
    folderId: string,
  ): Promise<void> {
    const [f] = await this.db
      .select()
      .from(mediaFolders)
      .where(
        and(eq(mediaFolders.id, folderId), eq(mediaFolders.bandId, bandId)),
      );
    if (!f || f.gigId !== gigId || !f.driveFolderId)
      throw new UnprocessableEntityException("Folder not found for this gig");
  }

  /** `live` also rejects soft-deleted songs, which `linkFileSong` would skip. */
  private async requireSong(
    bandId: string,
    songId: string,
    live = false,
  ): Promise<void> {
    const [s] = await this.db
      .select({ id: songs.id })
      .from(songs)
      .where(
        and(
          eq(songs.id, songId),
          eq(songs.bandId, bandId),
          ...(live ? [isNull(songs.deletedAt)] : []),
        ),
      );
    if (!s) throw new UnprocessableEntityException("Song not found");
  }

  private parentOf(ctx: DriveContext, row: SessionRow): Promise<string> {
    if (!row.gigId) return Promise.resolve(row.targetDriveFolderId!);
    return this.parentFor(ctx, row.gigId, row.folderId);
  }

  /** Drive parent for a folder choice; a deleted folder falls back to the gig folder. */
  private async parentFor(
    ctx: DriveContext,
    gigId: string,
    folderId: string | null,
  ): Promise<string> {
    if (folderId) {
      const [f] = await this.db
        .select()
        .from(mediaFolders)
        .where(eq(mediaFolders.id, folderId));
      if (f?.driveFolderId) return f.driveFolderId;
    }
    return this.structure.ensureGigFolder(ctx, gigId);
  }

  private async dto(row: SessionRow, item?: MediaItem): Promise<UploadSession> {
    if (item) return toDto(row, item);
    if (!row.gigId) return toDto(row, null);
    const live = row.mediaItemId ? await this.itemById(row.mediaItemId) : null;
    return toDto(row, live ? toItemDto(live) : null);
  }

  private async dtos(rows: SessionRow[]): Promise<UploadSession[]> {
    const ids = rows.flatMap((r) => (r.mediaItemId ? [r.mediaItemId] : []));
    const items = ids.length
      ? await this.db
          .select()
          .from(mediaItems)
          .where(and(inArray(mediaItems.id, ids), isNull(mediaItems.deletedAt)))
      : [];
    const byId = new Map(items.map((i) => [i.id, i]));
    return rows.map((r) => {
      const i = r.mediaItemId ? byId.get(r.mediaItemId) : undefined;
      return toDto(r, i ? toItemDto(i) : null);
    });
  }

  private async itemById(id: string) {
    const [i] = await this.db
      .select()
      .from(mediaItems)
      .where(and(eq(mediaItems.id, id), isNull(mediaItems.deletedAt)));
    return i ?? null;
  }

  /** Serialises work per key within this process. */
  private locked<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    const run = prev.then(fn, fn);
    const tail = run.catch(() => undefined);
    this.locks.set(key, tail);
    void tail.then(() => {
      if (this.locks.get(key) === tail) this.locks.delete(key);
    });
    return run;
  }
}

function toDto(row: SessionRow, item: MediaItem | null): UploadSession {
  return {
    id: row.id,
    gigId: row.gigId,
    status: row.status,
    bytesReceived: row.bytesReceived,
    totalBytes: row.totalBytes,
    chunkSize: UPLOAD_CHUNK_BYTES,
    fileName: row.fileName,
    mimeType: row.mimeType,
    fingerprint: row.fileFingerprint,
    folderId: row.folderId,
    songId: row.songId,
    driveFolderId: row.gigId ? null : row.targetDriveFolderId,
    createdAt: row.createdAt.toISOString(),
    item,
    ...(row.gigId ? {} : { file: fileOf(row) }),
  };
}

function fileOf(row: SessionRow): UploadSession["file"] {
  if (row.status !== "complete" || !row.driveFileId) return null;
  return {
    id: row.driveFileId,
    name: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.totalBytes,
  };
}
