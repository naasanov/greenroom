import { clock } from "../clock/clock.js";

export const FRESH_MS = 30_000;
export const STALE_MAX_MS = 10 * 60_000;

/** Caches one async value; concurrent callers share one fetch, errors fall back to a recent value. */
export class TtlCache<T> {
  private value: { data: T; at: number } | null = null;
  private inflight: Promise<T> | null = null;

  constructor(
    private readonly load: () => Promise<T>,
    private readonly now: () => number = () => clock.now(),
    private readonly freshMs: number = FRESH_MS,
  ) {}

  get(): Promise<T> {
    if (this.value && this.now() - this.value.at < this.freshMs) {
      return Promise.resolve(this.value.data);
    }
    this.inflight ??= this.refresh().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  clear(): void {
    this.value = null;
  }

  private async refresh(): Promise<T> {
    try {
      const data = await this.load();
      this.value = { data, at: this.now() };
      return data;
    } catch (e) {
      if (this.value && this.now() - this.value.at < STALE_MAX_MS) {
        return this.value.data;
      }
      throw e;
    }
  }
}
