import {
  BadGatewayException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from "@nestjs/common";
import { asc, inArray } from "drizzle-orm";
import { songLinkCache, songLinks, songs, type Database } from "@greenroom/db";
import {
  APPLE_MUSIC_PLAYLIST_MAX,
  SONG_ERROR_CODES,
  appleMusicSongRef,
  findMagicReference,
  providerSourceUrl,
  type AppleMusicExportResult,
  type AppleMusicSongRef,
} from "@greenroom/shared";
import {
  AppleMusicConnectionsService,
  type AppleMusicConnection,
} from "../apple-music/index.js";
import { DRIZZLE } from "../db/db.constants.js";
import {
  APPLE_MUSIC,
  type AppleMusicAdapter,
  type AppleMusicPlaylist,
} from "../integrations/index.js";
import { pickMatch, searchTerm } from "./apple-music-match.js";
import { normalizeSourceUrl } from "./source-url.js";

export interface AppleMusicExportableSong {
  id: string;
  title: string;
  artist: string | null;
  durationSeconds: number | null;
  spotifyTrackId: string | null;
  youtubeUrl: string | null;
}

// Apple documents no batch limit for adding tracks.
const ADD_BATCH = 100;
const LOOKUP_CONCURRENCY = 4;
const DESCRIPTION = "Exported from Greenroom";

/** Creates a playlist in the user's Apple Music library from ordered songs. */
@Injectable()
export class AppleMusicExportService {
  private readonly log = new Logger(AppleMusicExportService.name);

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(APPLE_MUSIC) private readonly appleMusic: AppleMusicAdapter,
    private readonly connections: AppleMusicConnectionsService,
  ) {}

  async exportSongs(
    userId: string,
    name: string,
    list: AppleMusicExportableSong[],
  ): Promise<AppleMusicExportResult> {
    const connection = await this.connections.require(userId);
    const considered = list.slice(0, APPLE_MUSIC_PLAYLIST_MAX);
    let playlist: AppleMusicPlaylist | undefined;
    let exported = 0;
    try {
      const found = await this.match(connection.storefront, considered);
      const ids = [...new Set(found.values())];
      if (ids.length === 0) {
        throw new UnprocessableEntityException({
          code: SONG_ERROR_CODES.nothingToExport,
          message: "None of these songs were found on Apple Music",
        });
      }
      const created = await this.appleMusic.createPlaylist(
        connection.userToken,
        { name, description: DESCRIPTION },
      );
      if (created.status !== "ok") throw await this.refused(userId, connection);
      playlist = created.playlist;
      for (let i = 0; i < ids.length; i += ADD_BATCH) {
        const batch = ids.slice(i, i + ADD_BATCH);
        const added = await this.appleMusic.addTracks(
          connection.userToken,
          playlist.id,
          batch,
        );
        if (added.status !== "ok") {
          throw await this.refused(userId, connection);
        }
        exported += batch.length;
      }
      return {
        playlistId: playlist.id,
        playlistUrl: playlist.url,
        name: playlist.name,
        exported,
        skipped: considered
          .filter((s) => !found.has(s.id))
          .map((s) => ({ songId: s.id, title: s.title })),
        leftOut: list.length - considered.length,
      };
    } catch (err) {
      const failure = this.toHttpError(err);
      throw playlist ? this.withPlaylist(failure, playlist, exported) : failure;
    }
  }

  /**
   * Catalog id per song id, in song order: the song's own id or Apple Music
   * reference, then the cached provider link, then a search. Unsure means absent.
   */
  private async match(
    storefront: string,
    list: AppleMusicExportableSong[],
  ): Promise<Map<string, string>> {
    const refs = await this.linkedSongs(list);
    const wanted = [...new Set([...refs.values()].map((r) => r.songId))];
    const present = new Set(
      (await this.appleMusic.songsByIds(storefront, wanted)).map((s) => s.id),
    );
    const results = await mapLimit(list, LOOKUP_CONCURRENCY, async (song) => {
      const ref = refs.get(song.id);
      if (ref) {
        if (present.has(ref.songId)) return ref.songId;
        // A link from another store can name a different release of the song.
        const local = await this.appleMusic.equivalentSong(
          storefront,
          ref.songId,
        );
        if (local) return local.id;
      }
      const candidates = await this.appleMusic.searchSongs(
        storefront,
        searchTerm(song),
      );
      return pickMatch(song, candidates)?.id ?? null;
    });
    const out = new Map<string, string>();
    list.forEach((song, i) => {
      const id = results[i];
      if (id) out.set(song.id, id);
    });
    return out;
  }

  /** The Apple Music song each song already points at, without asking anyone. */
  private async linkedSongs(
    list: AppleMusicExportableSong[],
  ): Promise<Map<string, AppleMusicSongRef>> {
    const out = new Map<string, AppleMusicSongRef>();
    if (list.length === 0) return out;
    const songIds = list.map((s) => s.id);
    const own = await this.db
      .select({ id: songs.id, appleMusicId: songs.appleMusicId })
      .from(songs)
      .where(inArray(songs.id, songIds));
    const appleIds = new Map(own.map((r) => [r.id, r.appleMusicId]));
    const rows = await this.db
      .select({
        songId: songLinks.songId,
        label: songLinks.label,
        value: songLinks.value,
      })
      .from(songLinks)
      .where(inArray(songLinks.songId, songIds))
      .orderBy(asc(songLinks.position), asc(songLinks.id));

    const sourceKeys = new Map<string, string>();
    for (const song of list) {
      const references = rows.filter((r) => r.songId === song.id);
      const id = appleIds.get(song.id);
      const ref = id
        ? { storefront: "", songId: id }
        : references
            .filter((r) => findMagicReference(r.label)?.key === "appleMusic")
            .map((r) => appleMusicSongRef(r.value))
            .find((r) => !!r);
      if (ref) {
        out.set(song.id, ref);
        continue;
      }
      const source = providerSourceUrl({ ...song, references });
      const key = source ? normalizeSourceUrl(source) : null;
      if (key) sourceKeys.set(song.id, key);
    }

    if (sourceKeys.size === 0) return out;
    const cached = await this.db
      .select({
        sourceUrl: songLinkCache.sourceUrl,
        links: songLinkCache.links,
      })
      .from(songLinkCache)
      .where(inArray(songLinkCache.sourceUrl, [...sourceKeys.values()]));
    const byKey = new Map(cached.map((r) => [r.sourceUrl, r.links]));
    for (const [songId, key] of sourceKeys) {
      const ref = appleMusicSongRef(byKey.get(key)?.["apple_music"]);
      if (ref) out.set(songId, ref);
    }
    return out;
  }

  private refused(
    userId: string,
    connection: AppleMusicConnection,
  ): Promise<HttpException> {
    return this.connections.refusedWrite(userId, connection.userToken);
  }

  private toHttpError(err: unknown): HttpException {
    if (err instanceof HttpException) return err;
    this.log.error(
      `apple music export failed: ${err instanceof Error ? err.message : String(err)}`,
    );
    return new BadGatewayException("Apple Music could not save the playlist");
  }

  /** Same status and body, plus where the partly filled playlist is and how many songs it holds. */
  private withPlaylist(
    err: HttpException,
    playlist: AppleMusicPlaylist,
    exported: number,
  ): HttpException {
    const body = err.getResponse();
    return new HttpException(
      {
        ...(typeof body === "string" ? { message: body } : body),
        playlistId: playlist.id,
        playlistUrl: playlist.url,
        exported,
      },
      err.getStatus(),
    );
  }
}

/** `fn` over every item, at most `limit` at a time; results keep the items' order. */
async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T) => Promise<R>,
): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!).catch((err: unknown) => {
        failed = true;
        throw err;
      });
    }
  };
  await Promise.all(Array.from({ length: limit }, worker));
  return out;
}
