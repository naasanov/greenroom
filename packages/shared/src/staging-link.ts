export const STAGING_LINK_START = "<!-- greenroom-staging-link v1 -->";
export const STAGING_LINK_END = "<!-- /greenroom-staging-link -->";

const SAFE_PATH = /^\/(?![/\\])[^\s\\\p{Cc}]*$/u;
const PATH_MAX = 500;
const PROBE_ORIGIN = "https://x.invalid";

/** True for a same-origin relative path like `/songs/1?file=2`; false for anything else. */
export function isSafeRelativePath(path: string): boolean {
  if (path.length > PATH_MAX || !SAFE_PATH.test(path)) return false;
  try {
    return new URL(path, PROBE_ORIGIN).origin === PROBE_ORIGIN;
  } catch {
    return false;
  }
}

/**
 * Reads the Open link from an issue body: the first marked section's
 * markdown link target (or bare content), only if it is a safe relative path.
 */
export function parseStagingLink(body: string | null): string | null {
  if (!body) return null;
  const start = body.indexOf(STAGING_LINK_START);
  if (start < 0) return null;
  const from = start + STAGING_LINK_START.length;
  const end = body.indexOf(STAGING_LINK_END, from);
  if (end < 0) return null;
  const section = body.slice(from, end);
  const link = /\[[^\]]*\]\(([^)]*)\)/.exec(section);
  const target = (link ? link[1] : section).trim();
  return isSafeRelativePath(target) ? target : null;
}
