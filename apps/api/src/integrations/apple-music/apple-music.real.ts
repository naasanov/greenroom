import { Logger } from "@nestjs/common";
import { clock } from "../../clock/clock.js";
import { httpRequest, type HttpOptions } from "../http.js";
import {
  AppleMusicTokenRejectedError,
  type AppleMusicAdapter,
  type AppleMusicStorefrontResult,
} from "./apple-music.adapter.js";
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
// Apple answers a valid developer token with 401 at random, and a 401 means the
// request was refused, so any method can repeat it without doing anything twice.
const AUTH_ATTEMPTS = 5;
const AUTH_BACKOFF_MS = 200;
const AUTH_BUDGET_MS = 10_000;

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
    if (res.status === 403) return { status: "unauthorized" };
    if (!res.ok) throw this.failure("storefront", res.status);
    const body = (await res.json()) as { data?: { id?: unknown }[] };
    const storefront = body.data?.[0]?.id;
    if (typeof storefront !== "string" || !/^[a-z]{2}$/.test(storefront))
      throw new Error("Apple Music returned no storefront");
    return { status: "ok", storefront };
  }

  /**
   * One call to Apple, repeating refused (401) attempts with the same developer
   * token. A new token is signed and tried once only after all of them fail.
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
    throw new AppleMusicTokenRejectedError();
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
