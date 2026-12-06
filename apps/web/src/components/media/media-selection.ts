/** Upload entry keys carry this prefix; gallery item ids never do. */
export const isTrayKey = (id: string) => id.startsWith("up-");

export interface SelectionScope {
  /** Selected gallery item ids, in gallery order. */
  selectedIds: string[];
  /** True when the bottom bar acts on tray entries rather than gallery items. */
  trayScope: boolean;
  /** Ids the bottom bar's Select all covers. */
  scopeIds: string[];
  allSelected: boolean;
  /** True when every tray entry is selected (the tray button reads Deselect all). */
  trayAllSelected: boolean;
}

/**
 * The bottom bar follows the tray while tray entries are selected, or while
 * nothing in the gallery is selected and the tray has entries.
 */
export function selectionScope(
  selected: ReadonlySet<string>,
  trayKeys: readonly string[],
  galleryIds: readonly string[],
): SelectionScope {
  const selectedIds = galleryIds.filter((id) => selected.has(id));
  const traySelected = trayKeys.filter((k) => selected.has(k)).length;
  const trayScope =
    traySelected > 0 || (selectedIds.length === 0 && trayKeys.length > 0);
  const scopeIds = trayScope ? [...trayKeys] : [...galleryIds];
  const scopeSelected = trayScope ? traySelected : selectedIds.length;
  return {
    selectedIds,
    trayScope,
    scopeIds,
    allSelected: scopeIds.length > 0 && scopeSelected === scopeIds.length,
    trayAllSelected: trayKeys.length > 0 && traySelected === trayKeys.length,
  };
}

/** Clears the selection when every id is already selected, otherwise selects exactly `ids`. */
export function toggleAll(
  selected: ReadonlySet<string>,
  ids: readonly string[],
): Set<string> {
  const all = ids.length > 0 && ids.every((id) => selected.has(id));
  return all ? new Set() : new Set(ids);
}

/** Replaces the selection with `ids`; an empty list leaves the selection untouched. */
export function selectOnly(
  selected: Set<string>,
  ids: readonly string[],
): Set<string> {
  return ids.length === 0 ? selected : new Set(ids);
}

/** Drops tray keys whose upload entry has left the queue; returns the same set when none did. */
export function pruneSelection(
  selected: Set<string>,
  entryKeys: ReadonlySet<string>,
): Set<string> {
  const stale = [...selected].filter((k) => isTrayKey(k) && !entryKeys.has(k));
  if (stale.length === 0) return selected;
  const next = new Set(selected);
  for (const k of stale) next.delete(k);
  return next;
}
