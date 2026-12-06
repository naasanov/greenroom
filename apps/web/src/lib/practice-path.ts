/** `/practices/<seriesId>?date=<YYYY-MM-DD>`: the deep link to one practice occurrence. */
export function practicePath(seriesId: string, date: string): string {
  return `/practices/${seriesId}?date=${date}`;
}
