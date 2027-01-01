import { Logger } from "@nestjs/common";
import { appleMusicPlaylistUrl } from "@greenroom/shared";
import { clock } from "../../clock/clock.js";
import { httpRequest, type HttpOptions } from "../http.js";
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
} from "./apple-music.adapter.js";
import {
  parseCatalogTracks,
  parseLibraryPlaylists,
  parseLibraryTracks,
  resourceName,
} from "./apple-music.parse.js";
import {
  DEVELOPER_TOKEN_TTL_SECONDS,
  readAppleMusicConfig,
  signDeveloperToken,
  type AppleMusicConfig,
} from "./developer-token.js";

const API = "https://api.music.apple.com/v1";
const HTTP: HttpOptions = {
  timeoutMs: 8000,
  maxRetries: 1,
  fallbackDelayMs: 500,
  maxDelayMs: 2000,
};
// Writes repeat only when rate limited, which means nothing was written.
const WRITE_HTTP: HttpOptions = {
  ...HTTP,
  maxRetries: 2,
  retryStatuses: [429],
};
// The most ids Apple takes in one catalog lookup, and results in one search.
const IDS_PER_LOOKUP = 300;
const SEARCH_LIMIT = 10;
// The largest page Apple documents for a library playlist's tracks.
const PAGE_SIZE = 100;
// Apple answers a valid developer token with 401 at random, and a 401 means the
// request was refused, so any method can repeat it without doing anything twice.
const AUTH_ATTEMPTS = 5;
const AUTH_BACKOFF_MS = 200;
const AUTH_BUDGET_MS = 10_000;
// The most one read may take, all its pages and retries included. A lookup has
// someone waiting on it; a full playlist read runs in the import job.
const BUDGETS = { lookupMs: 15_000, fullReadMs: 120_000 };
// Readable with the developer token alone.
const DEVELOPER_PROBE_PATH = "/storefronts/us";

// On a call carrying a user token, these statuses put the refusal on that token.
// `request` lets a 401 through only once the developer token has proved good.
const refusesUser = (status: number): boolean =>
  status === 401 || status === 403;

const sleepFor = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

// The cached server token is replaced this long before it expires.
const RENEW_MARGIN_MS = 5 * 60 * 1000;

export class RealAppleMusicAdapter implements AppleMusicAdapter {
  private readonly log = new Logger("AppleMusicAdapter");
  private readonly config: AppleMusicConfig | null;
  private server: { token: string; renewAt: number } | null = null;
  private retried401s = 0;

  constructor(
    env: NodeJS.ProcessEnv = process.env,
    private readonly sleep: (ms: number) => Promise<void> = sleepFor,
    private readonly budgets = BUDGETS,
  ) {
    this.config = readAppleMusicConfig(env);
    if (!this.config)
      this.log.warn("Apple Music is off: its settings are missing or invalid");
  }

  configured(): boolean {
    return !!this.config;
  }

  browserToken(origin: string): string | null {
    return this.config
      ? signDeveloperToken(this.config, { nowMs: clock.now(), origin })
      : null;
  }

  async storefront(userToken: string): Promise<AppleMusicStorefrontResult> {
    const res = await this.request("/me/storefront", userToken, {}, HTTP);
    if (refusesUser(res.status)) return { status: "unauthorized" };
    if (!res.ok) throw this.failure("storefront", res.status);
    const body = (await res.json()) as { data?: { id?: unknown }[] };
    const storefront = body.data?.[0]?.id;
    if (typeof storefront !== "string" || !/^[a-z]{2}$/.test(storefront))
      throw new Error("Apple Music returned no storefront");
    return { status: "ok", storefront };
  }

  async songsByIds(
    storefront: string,
    ids: string[],
  ): Promise<AppleMusicSong[]> {
    const out: AppleMusicSong[] = [];
    for (let i = 0; i < ids.length; i += IDS_PER_LOOKUP) {
      const query = new URLSearchParams({
        ids: ids.slice(i, i + IDS_PER_LOOKUP).join(","),
      });
      out.push(...(await this.catalogSongs(storefront, query)));
    }
    return out;
  }

  async equivalentSong(
    storefront: string,
    songId: string,
  ): Promise<AppleMusicSong | null> {
    const query = new URLSearchParams({ "filter[equivalents]": songId });
    const [song] = await this.catalogSongs(storefront, query);
    return song ?? null;
  }

  async searchSongs(
    storefront: string,
    term: string,
  ): Promise<AppleMusicSong[]> {
    const query = new URLSearchParams({
      types: "songs",
      limit: String(SEARCH_LIMIT),
      term,
    });
    const res = await this.request(
      `/catalog/${storefront}/search?${query}`,
      undefined,
      {},
      HTTP,
    );
    if (!res.ok) throw this.failure("search", res.status);
    const body = (await res.json()) as {
      results?: { songs?: { data?: unknown } };
    };
    return parseSongs(body.results?.songs?.data);
  }

  async libraryPlaylists(
    userToken: string,
  ): Promise<AppleMusicLibraryPlaylistsResult> {
    const res = await this.pages(
      "/me/library/playlists",
      {},
      userToken,
      this.bounded(this.budgets.lookupMs),
    );
    if (res.status === "unauthorized") return res;
    const data = res.status === "ok" ? res.data : [];
    return { status: "ok", playlists: parseLibraryPlaylists(data) };
  }

  async libraryPlaylist(
    userToken: string,
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicLibraryPlaylistResult> {
    const http = this.bounded(this.budgets.fullReadMs);
    const path = libraryPath(playlistId);
    const head = await this.playlistName(path, userToken, http);
    if (head.status !== "ok") return head;
    const tracks = await this.pages(
      `${path}/tracks`,
      { include: "catalog" },
      userToken,
      http,
    );
    if (tracks.status === "unauthorized") return tracks;
    // A playlist without songs has no tracks relationship to read.
    const data = tracks.status === "ok" ? tracks.data : [];
    return {
      status: "ok",
      name: head.name,
      tracks: parseLibraryTracks(data, storefront),
    };
  }

  async libraryPlaylistSummary(
    userToken: string,
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicLibrarySummaryResult> {
    const http = this.bounded(this.budgets.lookupMs);
    const path = libraryPath(playlistId);
    const head = await this.playlistName(path, userToken, http);
    if (head.status !== "ok") return head;
    const first = await this.page(`${path}/tracks`, {}, 0, userToken, http);
    if (first.status === "unauthorized") return first;
    return {
      status: "ok",
      name: head.name,
      trackCount: countTracks(first, (data) =>
        parseLibraryTracks(data, storefront),
      ),
    };
  }

  async catalogPlaylist(
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicCatalogPlaylistResult> {
    const http = this.bounded(this.budgets.fullReadMs);
    const path = catalogPath(storefront, playlistId);
    const head = await this.catalogName(path, http);
    if (head.status !== "ok") return head;
    const tracks = await this.pages(`${path}/tracks`, {}, undefined, http);
    const data = tracks.status === "ok" ? tracks.data : [];
    return {
      status: "ok",
      name: head.name,
      tracks: parseCatalogTracks(data, storefront),
    };
  }

  async catalogPlaylistSummary(
    storefront: string,
    playlistId: string,
  ): Promise<AppleMusicCatalogSummaryResult> {
    const http = this.bounded(this.budgets.lookupMs);
    const path = catalogPath(storefront, playlistId);
    const head = await this.catalogName(path, http);
    if (head.status !== "ok") return head;
    const first = await this.page(`${path}/tracks`, {}, 0, undefined, http);
    return {
      status: "ok",
      name: head.name,
      trackCount: countTracks(first, (data) =>
        parseCatalogTracks(data, storefront),
      ),
    };
  }

  async createPlaylist(
    userToken: string,
    input: { name: string; description: string },
  ): Promise<AppleMusicCreatePlaylistResult> {
    const res = await this.request(
      "/me/library/playlists",
      userToken,
      jsonPost({ attributes: input }),
      WRITE_HTTP,
    );
    if (refusesUser(res.status)) return { status: "unauthorized" };
    if (!res.ok) throw this.failure("create playlist", res.status);
    const body = (await res.json()) as { data?: { id?: unknown }[] };
    const id = body.data?.[0]?.id;
    if (typeof id !== "string" || !id)
      throw new Error("Apple Music returned no playlist");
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
    const res = await this.request(
      `/me/library/playlists/${encodeURIComponent(playlistId)}/tracks`,
      userToken,
      jsonPost({ data: songIds.map((id) => ({ id, type: "songs" })) }),
      WRITE_HTTP,
    );
    if (refusesUser(res.status)) return { status: "unauthorized" };
    if (!res.ok) throw this.failure("add tracks", res.status);
    await res.body?.cancel();
    return { status: "ok" };
  }

  /** Catalog songs matching a query; a 404 means none of them exist there. */
  private async catalogSongs(
    storefront: string,
    query: URLSearchParams,
  ): Promise<AppleMusicSong[]> {
    const res = await this.request(
      `/catalog/${storefront}/songs?${query}`,
      undefined,
      {},
      HTTP,
    );
    if (res.status === 404) {
      await res.body?.cancel();
      return [];
    }
    if (!res.ok) throw this.failure("song lookup", res.status);
    const body = (await res.json()) as { data?: unknown };
    return parseSongs(body.data);
  }

  /** HTTP options under which every call made with them shares one deadline. */
  private bounded(budgetMs: number): HttpOptions {
    return { ...HTTP, signal: AbortSignal.timeout(budgetMs) };
  }

  private async playlistName(
    path: string,
    userToken: string | undefined,
    http: HttpOptions,
  ): Promise<
    | { status: "ok"; name: string }
    | { status: "not-found" }
    | { status: "unauthorized" }
  > {
    const res = await this.request(path, userToken, {}, http);
    if (res.status === 404 || res.status === 400) {
      await res.body?.cancel();
      return { status: "not-found" };
    }
    if (refusesUser(res.status) && userToken) return { status: "unauthorized" };
    if (!res.ok) throw this.failure("playlist", res.status);
    const body = (await res.json()) as { data?: unknown };
    const name = resourceName(body.data);
    return name === null ? { status: "not-found" } : { status: "ok", name };
  }

  private async catalogName(
    path: string,
    http: HttpOptions,
  ): Promise<{ status: "ok"; name: string } | { status: "not-found" }> {
    const head = await this.playlistName(path, undefined, http);
    // Without a user token there is nothing Apple can call unauthorized.
    if (head.status === "unauthorized") throw this.failure("playlist", 403);
    return head;
  }

  /** One page of a list; `not-found` when the first page is a 404. */
  private async page(
    path: string,
    params: Record<string, string>,
    offset: number,
    userToken: string | undefined,
    http: HttpOptions,
  ): Promise<Page | { status: "not-found" } | { status: "unauthorized" }> {
    const query = new URLSearchParams({
      ...params,
      limit: String(PAGE_SIZE),
      ...(offset ? { offset: String(offset) } : {}),
    });
    const res = await this.request(`${path}?${query}`, userToken, {}, http);
    if (res.status === 404 && offset === 0) {
      await res.body?.cancel();
      return { status: "not-found" };
    }
    if (refusesUser(res.status) && userToken) return { status: "unauthorized" };
    if (!res.ok) throw this.failure("playlist page", res.status);
    const body = (await res.json()) as {
      data?: unknown;
      next?: unknown;
      meta?: { total?: unknown };
    };
    return {
      status: "ok",
      data: Array.isArray(body.data) ? (body.data as unknown[]) : [],
      next: typeof body.next === "string" ? body.next : null,
      total: body.meta?.total,
    };
  }

  /**
   * Every resource of a paged list; `not-found` when the first page is a 404.
   * Only the offset is taken from `next`, so the host and query stay ours.
   */
  private async pages(
    path: string,
    params: Record<string, string>,
    userToken: string | undefined,
    http: HttpOptions,
  ): Promise<
    | { status: "ok"; data: unknown[] }
    | { status: "not-found" }
    | { status: "unauthorized" }
  > {
    const data: unknown[] = [];
    let offset = 0;
    for (;;) {
      const page = await this.page(path, params, offset, userToken, http);
      if (page.status !== "ok") return page;
      data.push(...page.data);
      if (page.next === null) return { status: "ok", data };
      const next = Number(
        new URLSearchParams(page.next.split("?")[1]).get("offset"),
      );
      // A page that cannot be followed fails rather than importing half a list.
      if (!Number.isInteger(next) || next <= offset)
        throw new Error("Apple Music returned an unreadable next page");
      offset = next;
    }
  }

  /**
   * One call to Apple, repeating refused (401) attempts with the same developer
   * token. A new token is signed and tried once only after all of them fail.
   * A 401 is returned only for a user-token call whose developer token is good.
   */
  private async request(
    path: string,
    userToken: string | undefined,
    init: RequestInit,
    http: HttpOptions,
  ): Promise<Response> {
    const started = clock.now();
    let token = this.serverToken();
    let refused = 0;
    let resigned = false;
    let last: Response;
    for (;;) {
      const res = await httpRequest(
        `${API}${path}`,
        {
          ...init,
          headers: {
            ...(init.headers as Record<string, string> | undefined),
            authorization: `Bearer ${token}`,
            ...(userToken ? { "music-user-token": userToken } : {}),
          },
        },
        http,
      );
      if (res.status !== 401) {
        if (refused) this.logRefusals(refused, "succeeded");
        return res;
      }
      refused += 1;
      last = res;
      await res.body?.cancel();
      const retry =
        refused < AUTH_ATTEMPTS && clock.now() - started < AUTH_BUDGET_MS;
      if (!retry && resigned) break;
      // Jittered, so parallel calls do not repeat in step.
      await this.sleep(
        AUTH_BACKOFF_MS *
          2 ** Math.min(refused - 1, 3) *
          (0.5 + Math.random() / 2),
      );
      if (!retry) {
        resigned = true;
        this.server = null;
        token = this.serverToken();
      }
    }
    this.logRefusals(refused, "gave up");
    if (!userToken) throw new AppleMusicTokenRejectedError();
    // Apple answers an unusable user token with 401 as well as 403. The probe
    // throws unless the developer token is accepted without that user token.
    const probe = await this.request(DEVELOPER_PROBE_PATH, undefined, {}, http);
    await probe.body?.cancel();
    if (!probe.ok) throw new AppleMusicTokenRejectedError();
    return last;
  }

  // Counts only: nothing about the tokens or the request.
  private logRefusals(count: number, outcome: "succeeded" | "gave up"): void {
    this.retried401s += count;
    this.log.warn(
      `Apple Music answered 401 ${count} time(s), then ${outcome} (${this.retried401s} since start)`,
    );
  }

  // Server requests send no Origin header, so this token carries no origin claim.
  private serverToken(): string {
    if (!this.config) throw new Error("Apple Music is not configured");
    const now = clock.now();
    if (!this.server || now >= this.server.renewAt) {
      this.server = {
        token: signDeveloperToken(this.config, { nowMs: now }),
        renewAt: now + DEVELOPER_TOKEN_TTL_SECONDS * 1000 - RENEW_MARGIN_MS,
      };
    }
    return this.server.token;
  }

  // The status alone: bodies and headers can echo tokens.
  private failure(action: string, status: number): Error {
    return new Error(`Apple Music ${action} failed with status ${status}`);
  }
}

interface Page {
  status: "ok";
  data: unknown[];
  next: string | null;
  total: unknown;
}

const libraryPath = (playlistId: string): string =>
  `/me/library/playlists/${encodeURIComponent(playlistId)}`;

const catalogPath = (storefront: string, playlistId: string): string =>
  `/catalog/${storefront}/playlists/${encodeURIComponent(playlistId)}`;

/**
 * Songs counted from a first page: exact when it is the only one, else Apple's
 * `meta.total` if sent. A missing tracks list is an empty playlist.
 */
function countTracks(
  first: Page | { status: "not-found" | "unauthorized" },
  parse: (data: unknown[]) => unknown[],
): number | null {
  if (first.status !== "ok") return 0;
  if (first.next === null) return parse(first.data).length;
  const { total } = first;
  return typeof total === "number" && Number.isInteger(total) && total >= 0
    ? total
    : null;
}

const jsonPost = (body: unknown): RequestInit => ({
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

/** Catalog song resources; entries without an id, name and artist are dropped. */
function parseSongs(data: unknown): AppleMusicSong[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((raw: unknown) => {
    const { id, attributes } = (raw ?? {}) as {
      id?: unknown;
      attributes?: Record<string, unknown>;
    };
    const name = attributes?.["name"];
    const artistName = attributes?.["artistName"];
    const duration = attributes?.["durationInMillis"];
    if (
      typeof id !== "string" ||
      typeof name !== "string" ||
      typeof artistName !== "string"
    )
      return [];
    const durationMs = typeof duration === "number" ? duration : null;
    return [{ id, name, artistName, durationMs }];
  });
}
