/** A provider refused a read for rate or quota reasons; wait at least `retryAfterSeconds`. */
export class ProviderRateLimitError extends Error {
  constructor(
    message: string,
    readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = "ProviderRateLimitError";
  }
}
