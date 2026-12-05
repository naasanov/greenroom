import { format } from "date-fns";
import type { MediaItem } from "@greenroom/shared";

export type GroupedBy = "type" | "song" | "date";

/** Resolves a live song's title; undefined while the song list is not in. */
type SongTitle = ((songId: string) => string | undefined) | undefined;

const TYPES = [
  ["video/", "Video"],
  ["image/", "Images"],
  ["audio/", "Audio"],
  ["", "Other"],
] as const;

/** The item's group, with `order` placing the group among the others. */
function bucket(item: MediaItem, by: GroupedBy, songTitle: SongTitle) {
  if (by === "type") {
    const at = TYPES.findIndex(([p]) => (item.mimeType ?? "").startsWith(p));
    const name = TYPES[at]![1];
    return { key: `type:${name}`, name, order: String(at) };
  }
  if (by === "song") {
    // Without the song list, linked items share one neutral group.
    if (item.songId && !songTitle) {
      return { key: "song:pending", name: "Linked songs", order: "0" };
    }
    // A deleted song does not resolve, so its items count as unlinked.
    const name = item.songId ? songTitle?.(item.songId) : undefined;
    if (name === undefined) {
      return { key: "song:none", name: "No linked song", order: "1" };
    }
    return { key: `song:${item.songId}`, name, order: `0${name}` };
  }
  // The viewer's local day of createdAt: when the file was added to Drive.
  const added = new Date(item.createdAt);
  const day = format(added, "yyyy-MM-dd");
  const name = `Added ${format(added, "MMM d, yyyy")}`;
  return { key: `date:${day}`, name, order: day };
}

/** Every item in exactly one non-empty group, oldest first within each group. */
export function groupMedia(
  items: MediaItem[],
  by: GroupedBy,
  songTitle: SongTitle,
) {
  type Group = ReturnType<typeof bucket> & { items: MediaItem[] };
  const groups = new Map<string, Group>();
  const oldestFirst = [...items].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt),
  );
  for (const item of oldestFirst) {
    const b = bucket(item, by, songTitle);
    const group = groups.get(b.key) ?? { ...b, items: [] };
    group.items.push(item);
    groups.set(b.key, group);
  }
  return [...groups.values()].sort((a, b) => a.order.localeCompare(b.order));
}
