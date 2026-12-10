/**
 * The API's wall clock. With no offset it reads exactly like `Date.now()`; the test controller
 * can shift it, and time keeps flowing from the set instant so TTLs, retries and deadlines still expire.
 */
export class Clock {
  private offsetMs = 0;

  /** Epoch milliseconds. */
  now(): number {
    return Date.now() + this.offsetMs;
  }

  date(): Date {
    return new Date(this.now());
  }

  /** Test only: makes `now()` read `ms` at this instant and advance in real time from there. */
  setNow(ms: number): void {
    this.offsetMs = ms - Date.now();
  }

  /** Test only: returns to real time. */
  reset(): void {
    this.offsetMs = 0;
  }
}

/** The process-wide instance; helpers, adapters and fakes read it directly. */
export const clock = new Clock();
