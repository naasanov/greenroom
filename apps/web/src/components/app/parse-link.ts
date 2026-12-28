import { parseFolderParam } from "@/lib/files-path";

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

const DRIVE_ID = /^[\w-]{10,}$/;
const DRIVE_PATHS = [
  /^\/file\/(?:u\/\d+\/)?d\/([^/]+)/,
  /^\/drive\/(?:u\/\d+\/)?folders\/([^/]+)/,
];
const DOCS_PATH =
  /^\/(?:document|spreadsheets|presentation|forms)\/(?:u\/\d+\/)?d\/([^/]+)/;

const FILES_FOLDER_PATH = /^\/files\/([^/]+)\/?$/;
const API_ITEM_PATH =
  /^\/bands\/[^/]+\/files\/items\/([^/]+)(?:\/(?:content|thumbnail))?\/?$/;

/** True for greenroom.fyi and its subdomains. */
function isAppHost(hostname: string): boolean {
  return hostname === "greenroom.fyi" || hostname.endsWith(".greenroom.fyi");
}

/**
 * The Drive item id of a drive.google.com or docs.google.com file or folder link,
 * or of a Files link on a greenroom host (`/files?file=<id>`, `/files/<name>-<folderId>`, or an api
 * `/bands/<band>/files/items/<id>[/content]` link), else null.
 */
export function driveItemId(value: string): string | null {
  const url = parseLink(value);
  if (!url) return null;
  let id: string | null | undefined = null;
  if (url.hostname === "drive.google.com") {
    if (url.pathname === "/open") id = url.searchParams.get("id");
    else for (const re of DRIVE_PATHS) id ??= re.exec(url.pathname)?.[1];
  } else if (url.hostname === "docs.google.com") {
    id = DOCS_PATH.exec(url.pathname)?.[1];
  } else if (isAppHost(url.hostname)) {
    const file = url.searchParams.get("file");
    const apiItem = API_ITEM_PATH.exec(url.pathname)?.[1];
    if (apiItem) id = apiItem;
    else if (url.pathname === "/files" || url.pathname === "/files/") id = file;
    else {
      const folder = FILES_FOLDER_PATH.exec(url.pathname)?.[1];
      if (folder) id = file ?? parseFolderParam(folder);
    }
  }
  return id && DRIVE_ID.test(id) ? id : null;
}
