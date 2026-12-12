const BARE_HOST =
  /^(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?::\d+)?(?:[/?#]\S*)?$/i;

/** Returns a URL for explicit http(s) links and bare hostnames, else null. */
export function parseLink(value: string): URL | null {
  const text = value.trim();
  if (!text || /\s/.test(text)) return null;
  const explicit = /^https?:\/\//i.test(text);
  if (!explicit && !BARE_HOST.test(text)) return null;
  try {
    const url = new URL(explicit ? text : `https://${text}`);
    return /^(?:[^.]+\.)+[a-z]{2,}$/i.test(url.hostname) ? url : null;
  } catch {
    return null;
  }
}
