import { appleMusicSongRef, appleMusicSongUrl } from "@greenroom/shared";
import type { AppleMusicTrack } from "./apple-music.adapter.js";

const ARTWORK_SIZE = "600";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj =>
  typeof v === "object" && v !== null ? (v as Obj) : {};
const text = (v: unknown): string | null =>
  typeof v === "string" && v.trim() ? v : null;
const list = (v: unknown): Obj[] => (Array.isArray(v) ? v.map(obj) : []);
const millis = (v: unknown): number | null =>
  typeof v === "number" && v > 0 ? v : null;

/** The name of the first resource in a response's `data`. */
export function resourceName(data: unknown): string | null {
  return text(obj(list(data)[0]?.["attributes"])["name"]);
}

export function parseLibraryPlaylists(
  data: unknown[],
): { id: string; name: string }[] {
  return list(data).flatMap((raw) => {
    const id = text(raw["id"]);
    const name = text(obj(raw["attributes"])["name"]);
    return id && name ? [{ id, name }] : [];
  });
}

/** An https cover on Apple's image host, sized; null for anything else. */
function artwork(value: unknown): string | null {
  const template = text(obj(value)["url"]);
  if (!template) return null;
  const sized = template
    .replace("{w}", ARTWORK_SIZE)
    .replace("{h}", ARTWORK_SIZE)
    .replace("{c}", "bb")
    .replace("{f}", "jpg");
  try {
    const url = new URL(sized);
    return url.protocol === "https:" && url.hostname.endsWith(".mzstatic.com")
      ? sized
      : null;
  } catch {
    return null;
  }
}

const songLink = (
  value: unknown,
  storefront: string,
  songId: string,
): string => {
  const url = text(value);
  return url && appleMusicSongRef(url)
    ? url
    : appleMusicSongUrl(storefront, songId);
};

const catalogSongId = (value: unknown): string | null => {
  const id = text(value);
  return id && /^\d{1,20}$/.test(id) ? id : null;
};

/** Songs of a catalog playlist. */
export function parseCatalogTracks(
  data: unknown[],
  storefront: string,
): AppleMusicTrack[] {
  return list(data).flatMap((raw) => {
    const attributes = obj(raw["attributes"]);
    const id = catalogSongId(raw["id"]);
    const name = text(attributes["name"]);
    if (raw["type"] !== "songs" || !id || !name) return [];
    return [
      {
        catalogId: id,
        name,
        artistName: text(attributes["artistName"]),
        durationMs: millis(attributes["durationInMillis"]),
        artworkUrl: artwork(attributes["artwork"]),
        url: songLink(attributes["url"], storefront, id),
      },
    ];
  });
}

/**
 * Songs of a library playlist. The catalog song comes from the included
 * relationship, else from `playParams.catalogId`; without either it is an upload.
 */
export function parseLibraryTracks(
  data: unknown[],
  storefront: string,
): AppleMusicTrack[] {
  return list(data).flatMap((raw) => {
    const attributes = obj(raw["attributes"]);
    const name = text(attributes["name"]);
    if (raw["type"] !== "library-songs" || !name) return [];
    const catalog = obj(
      list(obj(obj(raw["relationships"])["catalog"])["data"])[0],
    );
    const known = obj(catalog["attributes"]);
    const id =
      catalogSongId(catalog["id"]) ??
      catalogSongId(obj(attributes["playParams"])["catalogId"]);
    return [
      {
        catalogId: id,
        name,
        artistName: text(attributes["artistName"]),
        durationMs:
          millis(attributes["durationInMillis"]) ??
          millis(known["durationInMillis"]),
        artworkUrl: id
          ? (artwork(known["artwork"]) ?? artwork(attributes["artwork"]))
          : null,
        url: id ? songLink(known["url"], storefront, id) : null,
      },
    ];
  });
}
