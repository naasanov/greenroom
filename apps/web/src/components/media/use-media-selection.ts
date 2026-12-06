import { useState } from "react";
import { pruneSelection } from "./media-selection";

/** Selection mode plus the selected ids and tray keys, pruned as uploads leave the queue. */
export function useMediaSelection(entryKeys: ReadonlySet<string>) {
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  // Setting state during render drops stale keys before the next paint.
  const pruned = pruneSelection(selected, entryKeys);
  if (pruned !== selected) setSelected(pruned);

  return { selecting, setSelecting, selected: pruned, setSelected };
}
