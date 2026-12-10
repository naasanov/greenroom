function statusOf(err: unknown): number | undefined {
  const e = err as {
    status?: unknown;
    code?: unknown;
    response?: { status?: unknown };
  };
  for (const v of [e?.response?.status, e?.status, e?.code]) {
    const n = typeof v === "string" ? Number(v) : v;
    if (typeof n === "number" && Number.isInteger(n)) return n;
  }
  return undefined;
}

function reasonsOf(err: unknown): string[] {
  const e = err as {
    errors?: { reason?: unknown }[];
    response?: { data?: { error?: { errors?: { reason?: unknown }[] } } };
  };
  const list = e?.errors ?? e?.response?.data?.error?.errors ?? [];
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
