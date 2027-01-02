import { asciiSlug } from "./slug.js";

export const UUID_TAIL =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `<title-slug>-<uuid>`; just the uuid when the title has no ascii letters or digits. */
export function gigSlugId(gig: { id: string; title: string }): string {
  const slug = asciiSlug(gig.title);
  return slug ? `${slug}-${gig.id}` : gig.id;
}

/** Extracts the trailing uuid from a route param; returns the param when none is found. */
export function parseGigId(param: string): string {
  let decoded = param;
  try {
    decoded = decodeURIComponent(param);
  } catch {
    // Keep the raw param.
  }
  return UUID_TAIL.exec(decoded)?.[0] ?? param;
}
