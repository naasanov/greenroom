import { clock } from "../clock/clock.js";

export const FRESH_MS = 30_000;
export const STALE_MAX_MS = 10 * 60_000;

/** Caches one async value; concurrent callers share one fetch, errors fall back to a recent value. */
export class TtlCache<T> {
  private value: { data: T; at: number } | null = null;
  private inflight: Promise<T> | null = null;
  private generation = 0;

  constructor(
    private readonly load: () => Promise<T>,
    private readonly now: () => number = () => clock.now(),
    private readonly freshMs: number = FRESH_MS,
  ) {}

  get(): Promise<T> {
    if (this.value && this.now() - this.value.at < this.freshMs) {
      return Promise.resolve(this.value.data);
    }
    if (!this.inflight) {
      const p: Promise<T> = this.refresh().finally(() => {
        if (this.inflight === p) this.inflight = null;
      });
      this.inflight = p;
    }
    return this.inflight;
  }

  /** Loads past the cache and stores the result; a failure rejects, with no stale fallback. */
  async reload(): Promise<T> {
    this.inflight = null;
    const generation = ++this.generation;
    const data = await this.load();
    if (generation === this.generation) this.value = { data, at: this.now() };
    return data;
  }

  /** Drops the value and detaches a running load: its result reaches its callers but is not cached. */
  clear(): void {
    this.value = null;
    this.inflight = null;
    this.generation++;
  }

  private async refresh(): Promise<T> {
    const generation = this.generation;
    try {
      const data = await this.load();
      if (generation === this.generation) this.value = { data, at: this.now() };
      return data;
    } catch (e) {
      if (this.value && this.now() - this.value.at < STALE_MAX_MS) {
        return this.value.data;
      }
      throw e;
    }
  }
}
