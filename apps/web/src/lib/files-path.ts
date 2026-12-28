const FILES_ROOT = "/files";
const MAX_SLUG = 40;
const FALLBACK_SLUG = "folder";
// Real Drive ids are never shorter; the slug scan stops before eating into one.
const MIN_ID_LENGTH = 19;
// The fake Drive behind e2e and dev mints these, hyphens included.
const FAKE_ID_TAIL = /(?:^|-)(fake-drive-\d+)$/;

/** Lowercase ascii words joined by hyphens, capped at 40 characters; `folder` when nothing survives. */
export function folderSlug(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_SLUG)
    .replace(/-+$/g, "");
  return slug || FALLBACK_SLUG;
}

/**
 * The address of a Files folder: `/files/<name-slug>-<driveId>`, or `/files`
 * for the root. The name only reads well; the trailing id resolves the folder.
 */
export function folderPath(folderId: string, name = ""): string {
  if (folderId === "root") return FILES_ROOT;
  return `${FILES_ROOT}/${folderSlug(name)}-${folderId}`;
}

/**
 * Possible Drive ids in a `/files/<segment>` route param, likeliest first: the
 * segment is `<name-slug>-<driveId>` or a bare id, and ids may hold hyphens, so
 * every hyphen boundary is a candidate. Slug words are lowercase letters and
 * digits, so the first guess drops leading words while a long enough id remains.
 */
export function folderIdCandidates(segment: string): string[] {
  let decoded = segment;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    // Keep the raw segment.
  }
  const fake = FAKE_ID_TAIL.exec(decoded);
  const parts = decoded.split("-");
  let guess = 0;
  while (
    guess < parts.length - 1 &&
    /^[a-z0-9]+$/.test(parts[guess]!) &&
    parts.slice(guess + 1).join("-").length >= MIN_ID_LENGTH
  ) {
    guess++;
  }
  const suffixes = parts.map((_, i) => parts.slice(i).join("-"));
  const ids = [
    ...(fake ? [fake[1]!] : []),
    parts.slice(guess).join("-"),
    ...suffixes.filter((id) => id.length >= MIN_ID_LENGTH),
  ];
  return [...new Set(ids)];
}

/** The likeliest Drive id in a `/files/<segment>` route param. */
export const parseFolderParam = (segment: string): string =>
  folderIdCandidates(segment)[0]!;
