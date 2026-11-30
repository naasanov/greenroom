const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Noon UTC on the first non-Saturday month end (M) at least 14 days after `real`. Today then sits in
 * the M and M+1 grids, and the +12 and +20 gigs (days 12 and 20 of M+1) share M+1's grid, outside M's.
 */
export function anchorFrom(real: Date): Date {
  const floor = real.getTime() + 14 * DAY_MS;
  for (let k = 0; ; k++) {
    const end = new Date(
      Date.UTC(real.getUTCFullYear(), real.getUTCMonth() + k + 1, 0, 12),
    );
    if (end.getTime() >= floor && end.getUTCDay() !== 6) return end;
  }
}
