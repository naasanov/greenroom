import { randomUUID } from "node:crypto";
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Logger,
  Injectable,
  NotFoundException,
  type OnModuleInit,
} from "@nestjs/common";
import { songLinks, songs, type Database } from "@greenroom/db";
import {
  SONG_ERROR_CODES,
  appleMusicPlaylistRef,
  type AppleMusicPlaylistRef,
  type ImportProgress,
  type ImportStatus,
  type PlaylistCheck,
} from "@greenroom/shared";
import { DRIZZLE } from "../db/db.constants.js";
import {
  SPOTIFY,
  parseSpotifyId,
  type SpotifyAdapter,
  type SpotifyPlaylistResult,
  type SpotifyTrack,
  type AppleMusicTrack,
} from "../integrations/index.js";
import { JobsService } from "../jobs/index.js";
import { SpotifyConnectionsService } from "../spotify-connect/index.js";
import { AppleMusicPlaylistsService } from "./apple-music-playlists.service.js";
import { SongIndex } from "./song-match.js";
import { SongsService } from "./songs.service.js";
import { clock } from "../clock/clock.js";

export const PLAYLIST_IMPORT_QUEUE = "songs-playlist-import";

type ImportJobData = { userId: string; bandId: string } & (
  | { source?: "spotify"; playlistId: string }
  | { source: "apple-music"; playlist: AppleMusicPlaylistRef }
);

/** One playlist entry as the library stores it. */
interface ImportTrack {
  title: string;
  artist: string | null;
  durationSeconds: number | null;
  imageUrl: string | null;
  spotifyTrackId: string | null;
  appleMusicId: string | null;
  link: { label: string; value: string } | null;
}

interface SourcePlaylist {
  name: string;
  tracks: ImportTrack[];
}

type Counters = Pick<
  ImportProgress,
  "total" | "done" | "added" | "skipped" | "failed"
>;

interface ImportOutput extends Counters {
  playlistName: string;
}

const PLAYLIST_URL_RE =
  /spotify:playlist:|open\.spotify\.com\/(?:intl-[a-z]+\/)?playlist\//;
const NOT_READABLE_MESSAGE =
  "Only playlists you own or collaborate on can be imported";
const MEMORY_TTL_MS = 60 * 60 * 1000;
// The longest title and artist the song form accepts.
const TEXT_MAX = 300;

const fromSpotify = (t: SpotifyTrack): ImportTrack => ({
  title: t.title,
  artist: t.artists.join(", ") || null,
  durationSeconds: Math.round(t.durationMs / 1000),
  imageUrl: t.albumArtUrl,
  spotifyTrackId: t.id,
  appleMusicId: null,
  link: { label: "Spotify", value: t.url },
});

const fromAppleMusic = (t: AppleMusicTrack): ImportTrack => ({
  title: t.name.slice(0, TEXT_MAX),
  artist: t.artistName?.slice(0, TEXT_MAX) ?? null,
  durationSeconds:
    t.durationMs === null ? null : Math.round(t.durationMs / 1000),
  imageUrl: t.artworkUrl,
  spotifyTrackId: null,
  appleMusicId: t.catalogId,
  link: t.url ? { label: "Apple Music", value: t.url } : null,
});

/**
 * Runs playlist imports as pg-boss jobs. Live counters sit in process memory;
 * the final summary is the job output, so it survives restarts.
 */
@Injectable()
export class ImportsService implements OnModuleInit {
  private readonly log = new Logger(ImportsService.name);
  private live = new Map<
    string,
    { bandId: string; progress: ImportProgress; expires: number }
  >();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(SPOTIFY) private readonly spotify: SpotifyAdapter,
    private readonly jobs: JobsService,
    private readonly songs: SongsService,
    private readonly connections: SpotifyConnectionsService,
    private readonly appleMusic: AppleMusicPlaylistsService,
  ) {}

  async onModuleInit(): Promise<void> {
    await this.jobs.register<ImportJobData, ImportOutput>(
      PLAYLIST_IMPORT_QUEUE,
      (data, job) => this.run(job.id, data),
      { queue: { retryLimit: 0 } },
    );
  }

  /** Looks the playlist up without queueing anything; a missing login is a 409. */
  async check(userId: string, url: string): Promise<PlaylistCheck> {
    const invalid: PlaylistCheck = {
      status: "invalid",
      name: null,
      trackCount: null,
    };
    const apple = this.appleRef(url);
    if (apple) {
      const playlist = await this.appleMusic.summary(userId, apple);
      return playlist
        ? {
            status: "importable",
            name: playlist.name,
            trackCount: playlist.trackCount,
          }
        : invalid;
    }
    const playlistId = PLAYLIST_URL_RE.test(url) ? parseSpotifyId(url) : null;
    if (!playlistId) return invalid;
    const token = await this.requireToken(userId);
    const res = await this.spotify.checkPlaylist(token, playlistId);
    switch (res.status) {
      case "ok":
        return {
          status: "importable",
          name: res.name,
          trackCount: res.trackCount,
        };
      case "metadata-only":
        return { status: "metadata-only", name: res.name, trackCount: null };
      case "not-found":
        return invalid;
      case "unauthorized":
        throw this.loginRequired();
    }
  }

  /** Validates the link, then queues the import; unreadable playlists are a 403, missing ones a 404. */
  async start(
    userId: string,
    bandId: string,
    url: string,
  ): Promise<ImportProgress> {
    const apple = this.appleRef(url);
    let data: ImportJobData;
    let found: { name: string; total: number };
    if (apple) {
      data = { userId, bandId, source: "apple-music", playlist: apple };
      // The job reads the songs, so this only confirms the playlist opens.
      const playlist = await this.appleMusic.summary(userId, apple);
      if (!playlist) throw this.playlistNotFound();
      found = { name: playlist.name, total: playlist.trackCount ?? 0 };
    } else {
      const playlistId = PLAYLIST_URL_RE.test(url) ? parseSpotifyId(url) : null;
      if (!playlistId) {
        throw new BadRequestException("Not a playlist link");
      }
      data = { userId, bandId, playlistId };
      const playlist = await this.load(data);
      found = { name: playlist.name, total: playlist.tracks.length };
    }
    const importId = randomUUID();
    const progress = this.blank(importId, "queued", found.name);
    progress.total = found.total;
    this.remember(importId, bandId, progress);
    try {
      await this.jobs.send<ImportJobData>(PLAYLIST_IMPORT_QUEUE, data, {
        id: importId,
        retryLimit: 0,
      });
    } catch (err) {
      this.live.delete(importId);
      throw err;
    }
    return { ...progress };
  }

  async status(bandId: string, importId: string): Promise<ImportProgress> {
    const mem = this.live.get(importId);
    if (mem) {
      if (mem.bandId !== bandId)
        throw new NotFoundException("Import not found");
      return { ...mem.progress };
    }
    const job = await this.jobs
      .getJob<ImportJobData>(PLAYLIST_IMPORT_QUEUE, importId)
      .catch(() => null);
    if (!job || job.data.bandId !== bandId) {
      throw new NotFoundException("Import not found");
    }
    const out = job.output as Partial<ImportOutput> | null;
    const status: ImportStatus =
      job.state === "completed"
        ? "completed"
        : job.state === "active"
          ? "running"
          : job.state === "created" || job.state === "retry"
            ? "queued"
            : "failed";
    return {
      ...this.blank(importId, status, out?.playlistName ?? null),
      ...(job.state === "completed" ? out : {}),
      error: status === "failed" ? "Import failed" : null,
    };
  }

  // ---- job body ----

  private async run(
    importId: string,
    data: ImportJobData,
  ): Promise<ImportOutput> {
    const progress =
      this.live.get(importId)?.progress ??
      this.blank(importId, "running", null);
    progress.status = "running";
    this.remember(importId, data.bandId, progress);
    try {
      const playlist = await this.load(data);
      progress.playlistName = playlist.name;
      progress.total = playlist.tracks.length;

      const index: SongIndex = await this.songs.index(data.bandId);
      for (const track of playlist.tracks) {
        await this.importTrack(data.bandId, track, index, progress);
        progress.done++;
      }
      progress.status = "completed";
      return {
        playlistName: playlist.name,
        total: progress.total,
        done: progress.done,
        added: progress.added,
        skipped: progress.skipped,
        failed: progress.failed,
      };
    } catch (err) {
      progress.status = "failed";
      progress.error = err instanceof Error ? err.message : "Import failed";
      throw err;
    } finally {
      this.live.get(importId)!.expires = clock.now() + MEMORY_TTL_MS;
    }
  }

  private appleRef(url: string): AppleMusicPlaylistRef | null {
    return this.appleMusic.configured() ? appleMusicPlaylistRef(url) : null;
  }

  /** The playlist's songs; a missing or unreadable one is an error for the client. */
  private async load(data: ImportJobData): Promise<SourcePlaylist> {
    if (data.source === "apple-music") {
      const playlist = await this.appleMusic.read(data.userId, data.playlist);
      if (!playlist) throw this.playlistNotFound();
      return {
        name: playlist.name,
        tracks: playlist.tracks.map(fromAppleMusic),
      };
    }
    const res = await this.fetchPlaylist(data.userId, data.playlistId);
    if (res.status === "forbidden" || res.status === "metadata-only") {
      throw new ForbiddenException({
        code: SONG_ERROR_CODES.playlistForbidden,
        message: NOT_READABLE_MESSAGE,
      });
    }
    if (res.status !== "ok") throw this.playlistNotFound();
    return {
      name: res.playlist.name,
      tracks: res.playlist.tracks.map(fromSpotify),
    };
  }

  private playlistNotFound(): NotFoundException {
    return new NotFoundException({
      code: SONG_ERROR_CODES.playlistNotFound,
      message: "Can't find this playlist. Check the link.",
    });
  }

  /** Reads via the user's Spotify login; no usable login is a 409 for the client to act on. */
  private async fetchPlaylist(
    userId: string,
    playlistId: string,
  ): Promise<Exclude<SpotifyPlaylistResult, { status: "unauthorized" }>> {
    const token = await this.requireToken(userId);
    const res = await this.spotify.getPlaylist(token, playlistId);
    if (res.status === "unauthorized") throw this.loginRequired();
    return res;
  }

  private async requireToken(userId: string): Promise<string> {
    const token = await this.connections.getAccessToken(userId);
    if (!token) throw this.loginRequired();
    return token;
  }

  private loginRequired(): ConflictException {
    return new ConflictException({
      code: SONG_ERROR_CODES.spotifyLoginRequired,
      message: "Connect Spotify to import playlists",
    });
  }

  private async importTrack(
    bandId: string,
    t: ImportTrack,
    index: SongIndex,
    progress: ImportProgress,
  ): Promise<void> {
    const probe = {
      title: t.title,
      artist: t.artist,
      spotifyTrackId: t.spotifyTrackId,
      appleMusicId: t.appleMusicId,
    };
    if (index.find(probe)) {
      progress.skipped++;
      return;
    }
    try {
      const id = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(songs)
          .values({
            bandId,
            title: t.title,
            artist: t.artist,
            durationSeconds: t.durationSeconds,
            imageUrl: t.imageUrl,
            appleMusicId: t.appleMusicId,
          })
          .returning({ id: songs.id });
        if (t.link) {
          await tx
            .insert(songLinks)
            .values({ songId: row!.id, ...t.link, position: 0 });
        }
        return row!.id;
      });
      index.add({ id, ...probe });
      progress.added++;
    } catch (err) {
      this.log.warn(
        `playlist track import failed bandId=${bandId} trackId=${t.spotifyTrackId ?? t.appleMusicId}: ${err instanceof Error ? err.message : String(err)}`,
      );
      progress.failed++;
    }
  }

  private blank(
    importId: string,
    status: ImportStatus,
    playlistName: string | null,
  ): ImportProgress {
    return {
      importId,
      status,
      playlistName,
      total: 0,
      done: 0,
      added: 0,
      skipped: 0,
      failed: 0,
      error: null,
    };
  }

  private remember(
    importId: string,
    bandId: string,
    progress: ImportProgress,
  ): void {
    const now = clock.now();
    for (const [id, v] of this.live) if (v.expires < now) this.live.delete(id);
    this.live.set(importId, {
      bandId,
      progress,
      expires: Number.POSITIVE_INFINITY,
    });
  }
}
