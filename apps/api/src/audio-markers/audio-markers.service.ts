import {
  BadRequestException,
  Inject,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { and, asc, count, eq, isNull, or } from "drizzle-orm";
import { audioMarkers, users, type Database } from "@greenroom/db";
import type {
  AudioMarker,
  CreateAudioMarker,
  UpdateAudioMarker,
} from "@greenroom/shared";
import { DRIZZLE } from "../db/db.constants.js";
import { FilesService } from "../files/files.service.js";

export const MAX_MARKERS_PER_FILE = 200;

const columns = {
  id: audioMarkers.id,
  fileId: audioMarkers.fileId,
  positionMs: audioMarkers.positionMs,
  title: audioMarkers.title,
  isPrivate: audioMarkers.isPrivate,
  note: audioMarkers.note,
  createdAt: audioMarkers.createdAt,
  updatedAt: audioMarkers.updatedAt,
  userId: users.id,
  displayName: users.displayName,
};

type Row = {
  id: string;
  fileId: string;
  positionMs: number;
  title: string;
  isPrivate: boolean;
  note: string;
  createdAt: Date;
  updatedAt: Date;
  userId: string | null;
  displayName: string | null;
};

const toMarker = (r: Row): AudioMarker => ({
  id: r.id,
  fileId: r.fileId,
  positionMs: r.positionMs,
  title: r.title,
  isPrivate: r.isPrivate && r.userId !== null,
  note: r.note,
  createdBy:
    r.userId && r.displayName
      ? { userId: r.userId, displayName: r.displayName }
      : null,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

/** Public markers, orphaned ones (creator deleted), and the caller's own private ones. */
const visibleTo = (userId: string) =>
  or(
    eq(audioMarkers.isPrivate, false),
    isNull(audioMarkers.createdBy),
    eq(audioMarkers.createdBy, userId),
  );

@Injectable()
export class AudioMarkersService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    private readonly files: FilesService,
  ) {}

  async list(
    bandId: string,
    userId: string,
    fileId: string,
  ): Promise<AudioMarker[]> {
    const rows = await this.db
      .select(columns)
      .from(audioMarkers)
      .leftJoin(users, eq(users.id, audioMarkers.createdBy))
      .where(
        and(
          eq(audioMarkers.bandId, bandId),
          eq(audioMarkers.fileId, fileId),
          visibleTo(userId),
        ),
      )
      .orderBy(asc(audioMarkers.positionMs), asc(audioMarkers.createdAt));
    return rows.map(toMarker);
  }

  async create(
    bandId: string,
    userId: string,
    fileId: string,
    body: CreateAudioMarker,
  ): Promise<AudioMarker> {
    const file = await this.files.stat(bandId, fileId);
    if (!file.mimeType.startsWith("audio/")) {
      throw new BadRequestException("Markers can only be added to audio files");
    }
    const [{ n } = { n: 0 }] = await this.db
      .select({ n: count() })
      .from(audioMarkers)
      .where(
        and(eq(audioMarkers.bandId, bandId), eq(audioMarkers.fileId, fileId)),
      );
    if (n >= MAX_MARKERS_PER_FILE) {
      throw new BadRequestException(
        `A file can have at most ${MAX_MARKERS_PER_FILE} markers`,
      );
    }
    const [row] = await this.db
      .insert(audioMarkers)
      .values({
        bandId,
        fileId,
        positionMs: body.positionMs,
        title: body.title,
        isPrivate: body.isPrivate ?? false,
        note: body.note ?? "",
        createdBy: userId,
      })
      .returning({ id: audioMarkers.id });
    return this.get(bandId, userId, row!.id);
  }

  async update(
    bandId: string,
    userId: string,
    id: string,
    body: UpdateAudioMarker,
  ): Promise<AudioMarker> {
    const current = await this.get(bandId, userId, id);
    if (body.isPrivate !== undefined && current.createdBy?.userId !== userId) {
      throw new ForbiddenException("Only the creator can change visibility");
    }
    await this.db
      .update(audioMarkers)
      .set({
        positionMs: body.positionMs,
        title: body.title,
        isPrivate: body.isPrivate,
        note: body.note,
      })
      .where(and(eq(audioMarkers.id, id), eq(audioMarkers.bandId, bandId)));
    return this.get(bandId, userId, id);
  }

  async remove(bandId: string, userId: string, id: string): Promise<void> {
    const rows = await this.db
      .delete(audioMarkers)
      .where(
        and(
          eq(audioMarkers.id, id),
          eq(audioMarkers.bandId, bandId),
          visibleTo(userId),
        ),
      )
      .returning({ id: audioMarkers.id });
    if (rows.length === 0) throw new NotFoundException("Marker not found");
  }

  private async get(
    bandId: string,
    userId: string,
    id: string,
  ): Promise<AudioMarker> {
    const [row] = await this.db
      .select(columns)
      .from(audioMarkers)
      .leftJoin(users, eq(users.id, audioMarkers.createdBy))
      .where(
        and(
          eq(audioMarkers.id, id),
          eq(audioMarkers.bandId, bandId),
          visibleTo(userId),
        ),
      );
    if (!row) throw new NotFoundException("Marker not found");
    return toMarker(row);
  }
}
