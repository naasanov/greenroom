const MAX_SLUG = 40;

/** Lowercase ascii words joined by hyphens, capped at 40 characters; empty when nothing survives. */
export function asciiSlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
}
