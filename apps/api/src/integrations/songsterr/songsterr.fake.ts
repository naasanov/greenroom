import {
  SongsterrInvalidGrantError,
  SongsterrRefusedError,
  SongsterrUnauthorizedError,
  SongsterrUnavailableError,
  type SongsterrAdapter,
  type SongsterrRefreshInput,
  type SongsterrResult,
  type SongsterrTokens,
} from "./songsterr.adapter.js";

export type FakeSongsterrMode = "ok" | "failing" | "refusing";

const hit = (
  songId: number,
  title: string,
  artist: string,
  instruments: string[],
): SongsterrResult => ({
  songId,
  title,
  artist,
  instruments,
  url: `https://www.songsterr.com/a/wsa/fake-tab-s${songId}`,
});

const wait = (ms: number) =>
  ms > 0 ? new Promise<void>((r) => setTimeout(r, ms)) : Promise.resolve();

/**
 * Deterministic Songsterr: only titles containing "Wonderwall" have results. Refresh tokens
 * start with "fake-songsterr-refresh" and work once, like the rotating real ones.
 */
export class FakeSongsterrAdapter implements SongsterrAdapter {
  private mode: FakeSongsterrMode = "ok";
  private searchDelayMs = 0;
  private refreshDelayMs = 0;
  private rejections = 0;
  private searchCalls: string[] = [];
  private refreshCalls = 0;
  private usedRefreshTokens = new Set<string>();
  private issued = 0;

  async refresh(input: SongsterrRefreshInput): Promise<SongsterrTokens> {
    this.refreshCalls++;
    const token = input.refreshToken;
    const spent = this.usedRefreshTokens.has(token);
    this.usedRefreshTokens.add(token);
    await wait(this.refreshDelayMs);
    if (spent || !token.startsWith("fake-songsterr-refresh")) {
      throw new SongsterrInvalidGrantError("fake: invalid_grant");
    }
    const n = ++this.issued;
    return {
      accessToken: `fake-songsterr-access-${n}`,
      refreshToken: `fake-songsterr-refresh-next-${n}`,
      expiresInSeconds: 3600,
    };
  }

  async search(
    _accessToken: string,
    query: string,
  ): Promise<SongsterrResult[]> {
    await wait(this.searchDelayMs);
    if (this.rejections > 0) {
      this.rejections--;
      throw new SongsterrUnauthorizedError("fake: unauthorized");
    }
    this.searchCalls.push(query);
    if (this.mode === "failing") {
      throw new SongsterrUnavailableError("fake: forced failure");
    }
    if (this.mode === "refusing") {
      throw new SongsterrRefusedError("fake: daily limit reached");
    }
    if (!/wonderwall/i.test(query)) return [];
    return [
      hit(11, "Wonderwall (Fingerstyle)", "Fake Band", [
        "Acoustic Guitar (steel)",
      ]),
      hit(12, "WONDERwaLL (Oasis)", "Other Band", ["Distortion Guitar"]),
      hit(13, "Wonderwall", "Fake Band", [
        "Violin",
        "Acoustic Guitar (steel)",
        "Electric Bass (pick)",
        "Drums",
      ]),
      hit(14, "Wonderwall (Bass Cover)", "The Fake Band", [
        "Electric Bass (finger)",
      ]),
      hit(15, "Wonderwall (Drums Only)", "Fake Band", ["Drums"]),
    ];
  }

  // ---- test controls ----

  configure(options: {
    mode?: FakeSongsterrMode;
    searchDelayMs?: number;
    refreshDelayMs?: number;
    rejectSearches?: number;
  }): void {
    this.mode = options.mode ?? this.mode;
    this.searchDelayMs = options.searchDelayMs ?? this.searchDelayMs;
    this.refreshDelayMs = options.refreshDelayMs ?? this.refreshDelayMs;
    this.rejections = options.rejectSearches ?? this.rejections;
  }

  calls(): { searches: string[]; refreshes: number } {
    return { searches: [...this.searchCalls], refreshes: this.refreshCalls };
  }

  reset(): void {
    this.mode = "ok";
    this.searchDelayMs = 0;
    this.refreshDelayMs = 0;
    this.rejections = 0;
    this.searchCalls = [];
    this.refreshCalls = 0;
    this.usedRefreshTokens.clear();
    this.issued = 0;
  }
}
