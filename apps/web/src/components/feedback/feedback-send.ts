import { isApiError } from "@/lib/api";

/** Waits between attempts, about a minute in total to outlast an api restart. */
export const RETRY_DELAYS_MS = [2000, 4000, 8000, 15000, 30000];

/**
 * True when the api looks unreachable: the request failed in the network, or a
 * 502/503 came without the api's JSON body, so the platform sent it.
 */
export function isRestartFailure(e: unknown): boolean {
  if (e instanceof TypeError) return true;
  return (
    isApiError(e) &&
    (e.status === 502 || e.status === 503) &&
    Object.keys(e.body).length === 0
  );
}

export interface Submission {
  id: string;
  /** An earlier attempt may have been posted, so the api must check first. */
  attempted: boolean;
}

// Module scope, like the draft: a kept note keeps its id across remounts.
let pending: (Submission & { key: string }) | null = null;

/** The same note on the same ticket keeps its id until it is delivered. */
export function submissionFor(
  ticket: number | undefined,
  message: string,
): Submission {
  const key = JSON.stringify([ticket ?? null, message]);
  if (pending?.key !== key) {
    pending = { key, id: crypto.randomUUID(), attempted: false };
  }
  return pending;
}

/**
 * Posts a submission, retrying while the api is unreachable. Every attempt
 * after the first is flagged as a retry, so it is never posted twice.
 */
export async function deliverFeedback(
  submission: Submission,
  post: (id: string, retry: boolean) => Promise<unknown>,
  {
    delays = RETRY_DELAYS_MS,
    onRetry,
  }: { delays?: number[]; onRetry?: () => void } = {},
): Promise<void> {
  for (let i = 0; ; i++) {
    const retry = submission.attempted;
    submission.attempted = true;
    try {
      await post(submission.id, retry);
      pending = null;
      return;
    } catch (e) {
      const delay = delays[i];
      if (delay === undefined || !isRestartFailure(e)) throw e;
      onRetry?.();
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }
}
