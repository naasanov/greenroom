function statusOf(err: unknown): number | undefined {
  const e = err as {
    status?: unknown;
    code?: unknown;
    response?: { status?: unknown };
  };
  for (const v of [e?.response?.status, e?.status, e?.code]) {
    const n = typeof v === "string" ? Number(v) : v;
    // The range skips non-HTTP numeric codes, such as a fetch timeout's DOMException 23.
    if (typeof n === "number" && Number.isInteger(n) && n >= 100 && n < 600)
      return n;
  }
  return undefined;
}

type ErrorList = { reason?: unknown }[];

/** The `error.errors` of a Google error body, given parsed or as JSON text. */
function errorsIn(body: unknown): ErrorList | undefined {
  let parsed = body;
  if (typeof body === "string") {
    try {
      parsed = JSON.parse(body);
    } catch {
      return undefined;
    }
  }
  const list = (parsed as { error?: { errors?: unknown } } | null | undefined)
    ?.error?.errors;
  return Array.isArray(list) ? (list as ErrorList) : undefined;
}

function reasonsOf(err: unknown): string[] {
  const e = err as {
    errors?: ErrorList;
    message?: unknown;
    response?: { data?: unknown };
  };
  // A streamed request leaves the error body unparsed, sometimes only in the message.
  const list =
    e?.errors ?? errorsIn(e?.response?.data) ?? errorsIn(e?.message) ?? [];
  return list.flatMap((x) => (typeof x?.reason === "string" ? [x.reason] : []));
}

/**
 * True when a Drive call failed for a reason a retry may fix: a network error
 * with no HTTP status, 408, 429, any 5xx, or a 403 that names a rate limit or
 * quota. Other 4xx answers (400, 401, plain 403) are definitive.
 */
export function isTransientDriveError(err: unknown): boolean {
  const status = statusOf(err);
  if (status === undefined) return true;
  if (status === 408 || status === 429 || status >= 500) return true;
  return (
    status === 403 && reasonsOf(err).some((r) => /ratelimit|quota/i.test(r))
  );
}
