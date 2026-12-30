import type { FileEntry } from "@greenroom/shared";
import { isProtected } from "./file-utils";

/** The entries a drag of `draggedId` carries: the whole selection when it is selected, else just that entry. Protected entries never travel. */
export function dragGroup(
  draggedId: string,
  items: FileEntry[],
  selected: Set<string> | null,
): FileEntry[] {
  const group = selected?.has(draggedId)
    ? items.filter((i) => selected.has(i.id))
    : items.filter((i) => i.id === draggedId);
  return group.filter((i) => !isProtected(i));
}
