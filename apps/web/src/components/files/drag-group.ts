import type { FileEntry } from "@greenroom/shared";

/** The entries a drag of `draggedId` carries: the whole selection when it is selected, else just that entry. */
export function dragGroup(
  draggedId: string,
  items: FileEntry[],
  selected: Set<string> | null,
): FileEntry[] {
  return selected?.has(draggedId)
    ? items.filter((i) => selected.has(i.id))
    : items.filter((i) => i.id === draggedId);
}
