import { appleMusicPlaylistUrl } from "@greenroom/shared";
import {
  AppleMusicTokenRejectedError,
  type AppleMusicAdapter,
  type AppleMusicAddTracksResult,
  type AppleMusicCatalogPlaylistResult,
  type AppleMusicCatalogSummaryResult,
  type AppleMusicCreatePlaylistResult,
  type AppleMusicLibraryPlaylistResult,
  type AppleMusicLibraryPlaylistsResult,
  type AppleMusicLibrarySummaryResult,
  type AppleMusicSong,
  type AppleMusicStorefrontResult,
  type AppleMusicTrack,
} from "./apple-music.adapter.js";

/** Every user token the fake accepts starts with this; the web app's fake connect makes them. */
export const FAKE_APPLE_MUSIC_TOKEN_PREFIX = "fake-music-user-";

export interface FakeAppleMusicSong extends AppleMusicSong {
  /** A song id from another catalog that this one stands for. */
  equivalentOf?: string;
}

export interface FakeAppleMusicPlaylist {
  id: string;
  name: string;
  description: string;
  songIds: string[];
}

/** A playlist the fake can be asked to import. */
export interface FakeAppleMusicSource {
  id: string;
  name: string;
  tracks: AppleMusicTrack[];
}

/** What goes wrong until reset. `expired` and `no-subscription` refuse library reads too. */
export const FAKE_APPLE_MUSIC_WRITE_FAILURES = [
  "expired",
  "no-subscription",
  "tracks-error",
] as const;
export type FakeAppleMusicWriteFailure =
  (typeof FAKE_APPLE_MUSIC_WRITE_FAILURES)[number];

const summary = (playlist: { name: string; tracks: AppleMusicTrack[] }) => ({
  status: "ok" as const,
  name: playlist.name,
  trackCount: playlist.tracks.length,
});

export class FakeAppleMusicAdapter implements AppleMusicAdapter {
  private available = true;
  private refusals = 0;
  private catalog: FakeAppleMusicSong[] = [];
  private playlists: FakeAppleMusicPlaylist[] = [];
  private writeFailure: FakeAppleMusicWriteFailure | null = null;
  private library: FakeAppleMusicSource[] = [];
  private shared: (FakeAppleMusicSource & { storefront: string })[] = [];

  configured(): boolean {
    return this.available;
  }

  browserToken(origin: string): string | null {
    return this.available ? `fake-developer-token:${origin}` : null;
  }

  async storefront(userToken: string): Promise<AppleMusicStorefrontResult> {
    this.refuseIfAsked();
    if (
      !userToken.startsWith(FAKE_APPLE_MUSIC_TOKEN_PREFIX) ||
      this.writeFailure === "expired"
    )
      return { status: "unauthorized" };
    return { status: "ok", storefront: "us" };
  }

  async songsByIds(
    _storefront: string,
    ids: string[],
  ): Promise<AppleMusicSong[]> {
    return this.catalog.filter((s) => ids.includes(s.id));
  }

  async equivalentSong(
    _storefront: string,
    songId: string,
  ): Promise<AppleMusicSong | null> {
    return this.catalog.find((s) => s.equivalentOf === songId) ?? null;
  }

  /** Songs whose title appears in the term, in the order they were added. */
  async searchSongs(
    _storefront: string,
    term: string,
  ): Promise<AppleMusicSong[]> {
    const wanted = term.toLowerCase();
    return this.catalog.filter((s) => wanted.includes(s.name.toLowerCase()));
  }

  async libraryPlaylists(
    userToken: string,
  ): Promise<AppleMusicLibraryPlaylistsResult> {
    this.refuseIfAsked();
    if (!(await this.canWrite(userToken))) return { status: "unauthorized" };
    return {
      status: "ok",
      playlists: this.library.map(({ id, name }) => ({ id, name })),
    };
  }

  async libraryPlaylist(
    userToken: string,
    _storefront: string,
    playlistId: string,
  ): Promise<AppleMusicLibraryPlaylistResult> {
    this.refuseIfAsked();
    if (!(await this.canWrite(userToken))) return { status: "unauthorized" };
    const found = this.library.find((p) => p.id === playlistId);
    return found
      ? { status: "ok", name: found.name, tracks: found.tracks }
      : { status: "not-found" };
  }

  async catalogPlaylist(
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicCatalogPlaylistResult> {
    this.refuseIfAsked();
    const found = this.shared.find(
      (p) => p.id === playlistId && p.storefront === storefront,
    );
    return found
      ? { status: "ok", name: found.name, tracks: found.tracks }
      : { status: "not-found" };
  }

  async libraryPlaylistSummary(
    userToken: string,
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicLibrarySummaryResult> {
    const res = await this.libraryPlaylist(userToken, storefront, playlistId);
    return res.status === "ok" ? summary(res) : res;
  }

  async catalogPlaylistSummary(
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicCatalogSummaryResult> {
    const res = await this.catalogPlaylist(storefront, playlistId);
    return res.status === "ok" ? summary(res) : res;
  }

  async createPlaylist(
    userToken: string,
    input: { name: string; description: string },
  ): Promise<AppleMusicCreatePlaylistResult> {
    this.refuseIfAsked();
    if (!(await this.canWrite(userToken))) return { status: "unauthorized" };
    const id = `p.fake${this.playlists.length + 1}`;
    this.playlists.push({ id, ...input, songIds: [] });
    return {
      status: "ok",
      playlist: { id, name: input.name, url: appleMusicPlaylistUrl(id) },
    };
  }

  async addTracks(
    userToken: string,
    playlistId: string,
    songIds: string[],
  ): Promise<AppleMusicAddTracksResult> {
    if (!(await this.canWrite(userToken))) return { status: "unauthorized" };
    if (this.writeFailure === "tracks-error")
      throw new Error("Apple Music add tracks failed with status 500");
    const playlist = this.playlists.find((p) => p.id === playlistId);
    if (!playlist) throw new Error("No such Apple Music playlist");
    playlist.songIds.push(...songIds);
    return { status: "ok" };
  }

  createdPlaylists(): FakeAppleMusicPlaylist[] {
    return this.playlists;
  }

  /** Test control: adds songs to the catalog every storefront shares. */
  addSongs(songs: FakeAppleMusicSong[]): void {
    this.catalog.push(...songs);
  }

  /** Test control: adds a playlist to the fake user's library. */
  addLibraryPlaylist(playlist: FakeAppleMusicSource): void {
    this.library.push(playlist);
  }

  /** Test control: adds a public playlist to one store. */
  addCatalogPlaylist(
    playlist: FakeAppleMusicSource & { storefront: string },
  ): void {
    this.shared.push(playlist);
  }

  /** Test control: `null` clears the failure. */
  setWriteFailure(failure: FakeAppleMusicWriteFailure | null): void {
    this.writeFailure = failure;
  }

  /** Test control: false behaves like a server without Apple Music settings. */
  setAvailable(available: boolean): void {
    this.available = available;
  }

  /** Test control: the next call fails as if Apple kept refusing the developer token. */
  refuseDeveloperToken(): void {
    this.refusals = 1;
  }

  reset(): void {
    this.refusals = 0;
    this.available = true;
    this.catalog = [];
    this.playlists = [];
    this.writeFailure = null;
    this.library = [];
    this.shared = [];
  }

  private async canWrite(userToken: string): Promise<boolean> {
    return (
      userToken.startsWith(FAKE_APPLE_MUSIC_TOKEN_PREFIX) &&
      this.writeFailure !== "expired" &&
      this.writeFailure !== "no-subscription"
    );
  }

  private refuseIfAsked(): void {
    if (!this.refusals) return;
    this.refusals -= 1;
    throw new AppleMusicTokenRejectedError();
  }
}
