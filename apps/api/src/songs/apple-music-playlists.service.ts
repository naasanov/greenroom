import {
  BadGatewayException,
  HttpException,
  Inject,
  Injectable,
  Logger,
} from "@nestjs/common";
import type {
  AppleMusicLibraryPlaylists,
  AppleMusicPlaylistRef,
} from "@greenroom/shared";
import { AppleMusicConnectionsService } from "../apple-music/index.js";
import {
  APPLE_MUSIC,
  type AppleMusicAdapter,
  type AppleMusicTrack,
} from "../integrations/index.js";

const NEEDS_SUBSCRIPTION =
  "Reading your Apple Music playlists needs an active subscription";

export interface AppleMusicPlaylistSongs {
  name: string;
  tracks: AppleMusicTrack[];
}

/** Reads the playlists an import can start from: the person's own and public ones. */
@Injectable()
export class AppleMusicPlaylistsService {
  private readonly log = new Logger(AppleMusicPlaylistsService.name);

  constructor(
    @Inject(APPLE_MUSIC) private readonly appleMusic: AppleMusicAdapter,
    private readonly connections: AppleMusicConnectionsService,
  ) {}

  /** False when the server has Apple Music off. */
  configured(): boolean {
    return this.appleMusic.configured();
  }

  list(userId: string): Promise<AppleMusicLibraryPlaylists> {
    return this.guard(async () => {
      const { userToken } = await this.connections.require(userId);
      const res = await this.appleMusic.libraryPlaylists(userToken);
      if (res.status !== "ok") throw await this.refused(userId, userToken);
      return { playlists: res.playlists };
    });
  }

  /** Null when there is no such playlist. Only a library playlist needs a sign-in. */
  read(
    userId: string,
    ref: AppleMusicPlaylistRef,
  ): Promise<AppleMusicPlaylistSongs | null> {
    return this.open(
      userId,
      ref,
      (store, id) => this.appleMusic.catalogPlaylist(store, id),
      (token, store, id) => this.appleMusic.libraryPlaylist(token, store, id),
    );
  }

  /** `read` without the songs, for the cost of one page of them at most. */
  summary(
    userId: string,
    ref: AppleMusicPlaylistRef,
  ): Promise<{ name: string; trackCount: number | null } | null> {
    return this.open(
      userId,
      ref,
      (store, id) => this.appleMusic.catalogPlaylistSummary(store, id),
      (token, store, id) =>
        this.appleMusic.libraryPlaylistSummary(token, store, id),
    );
  }

  private open<T extends { status: "ok" }>(
    userId: string,
    ref: AppleMusicPlaylistRef,
    fromCatalog: (
      storefront: string,
      playlistId: string,
    ) => Promise<T | { status: "not-found" }>,
    fromLibrary: (
      userToken: string,
      storefront: string,
      playlistId: string,
    ) => Promise<T | { status: "not-found" } | { status: "unauthorized" }>,
  ): Promise<T | null> {
    return this.guard(async () => {
      if (ref.kind === "catalog") {
        const res = await fromCatalog(ref.storefront, ref.playlistId);
        return res.status === "ok" ? res : null;
      }
      const { userToken, storefront } = await this.connections.require(userId);
      const res = await fromLibrary(userToken, storefront, ref.playlistId);
      if (res.status === "unauthorized")
        throw await this.refused(userId, userToken);
      return res.status === "ok" ? res : null;
    });
  }

  private refused(userId: string, userToken: string): Promise<HttpException> {
    return this.connections.refused(userId, userToken, NEEDS_SUBSCRIPTION);
  }

  /** Anything but an error meant for the person becomes one plain 502. */
  private async guard<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run();
    } catch (err) {
      if (err instanceof HttpException) throw err;
      this.log.error(
        `apple music playlist read failed: ${err instanceof Error ? err.message : String(err)}`,
      );
      throw new BadGatewayException("Apple Music is not answering right now");
    }
  }
}
