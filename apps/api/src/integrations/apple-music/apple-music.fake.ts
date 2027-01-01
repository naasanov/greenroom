import {
  AppleMusicTokenRejectedError,
  appleMusicPlaylistUrl,
  type AppleMusicAdapter,
  type AppleMusicAddTracksResult,
  type AppleMusicCreatePlaylistResult,
  type AppleMusicSong,
  type AppleMusicStorefrontResult,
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

/** What goes wrong with library writes until reset. */
export const FAKE_APPLE_MUSIC_WRITE_FAILURES = [
  "expired",
  "no-subscription",
  "tracks-error",
] as const;
export type FakeAppleMusicWriteFailure =
  (typeof FAKE_APPLE_MUSIC_WRITE_FAILURES)[number];

export class FakeAppleMusicAdapter implements AppleMusicAdapter {
  private available = true;
  private refusals = 0;
  private catalog: FakeAppleMusicSong[] = [];
  private playlists: FakeAppleMusicPlaylist[] = [];
  private writeFailure: FakeAppleMusicWriteFailure | null = null;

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
