"use client";

import { Grid2x2, Grid3x3, List } from "lucide-react";
import { createLocalChoice } from "@/lib/use-local-choice";
import type { SegmentedOption } from "./segmented-toggle";

/** The layout choice shared by the Files page and the gig media page. */
export type ViewMode = "list" | "large" | "compact";

const KEY = "greenroom:view-mode";
const MODES: readonly ViewMode[] = ["list", "large", "compact"];

// The earlier per-page keys; the first load adopts one so existing choices survive.
const LEGACY: [string, Record<string, ViewMode>][] = [
  ["gr-files-view", { list: "list", grid: "large", compact: "compact" }],
  [
    "greenroom:media-density",
    { large: "large", compact: "compact", names: "list" },
  ],
];

function adoptLegacy() {
  try {
    if (localStorage.getItem(KEY)) return;
    for (const [key, map] of LEGACY) {
      const mapped = map[localStorage.getItem(key) ?? ""];
      if (mapped) {
        localStorage.setItem(KEY, mapped);
        return;
      }
    }
  } catch {
    // Storage can be blocked; the defaults apply.
  }
}
if (typeof window !== "undefined") adoptLegacy();

/** Builds the hook for one page; each page keeps its own default until a choice is made. */
export const createViewModeChoice = (fallback: ViewMode) =>
  createLocalChoice<ViewMode>(KEY, MODES, fallback);

export const VIEW_MODE_OPTIONS: SegmentedOption<ViewMode>[] = [
  { value: "list", label: "List", icon: <List />, iconOnly: true },
  {
    value: "large",
    label: "Large previews",
    icon: <Grid2x2 />,
    iconOnly: true,
  },
  {
    value: "compact",
    label: "Compact previews",
    icon: <Grid3x3 />,
    iconOnly: true,
  },
];
