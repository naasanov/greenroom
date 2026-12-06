"use client";

import { Lock, MapPinPlus } from "lucide-react";
import type { AudioMarker } from "@greenroom/shared";
import { cn } from "@/lib/utils";
import { formatTime } from "./format-time";

/** Scrollable list of a file's markers shown under the waveform. */
export function MarkerList({
  markers,
  activeId,
  onSelect,
  onAdd,
  addDisabled,
}: {
  markers: readonly AudioMarker[];
  activeId: string | null;
  onSelect(id: string): void;
  onAdd(): void;
  addDisabled: boolean;
}) {
  return (
    <ul
      aria-label="Markers"
      className="flex max-h-full min-h-0 flex-col gap-1 overflow-y-auto overscroll-contain"
    >
      {markers.length === 0 && (
        <li
          data-testid="marker-empty"
          className="px-1 py-1 text-sm text-white/60"
        >
          No markers yet
        </li>
      )}
      {markers.map((m) => (
        <li key={m.id}>
          <button
            type="button"
            data-testid="marker-row"
            data-title={m.title}
            aria-pressed={m.id === activeId}
            onClick={() => onSelect(m.id)}
            className={cn(
              "flex min-h-12 w-full items-center gap-3 rounded-lg px-3 py-2 text-left text-white outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60",
              m.id === activeId ? "bg-white/15" : "bg-white/5",
            )}
          >
            <span className="shrink-0 font-mono text-sm tabular-nums text-white/80">
              {formatTime(m.positionMs, true)}
            </span>
            <span className={cn("min-w-0", m.note ? "max-w-1/2" : "flex-1")}>
              <span className="flex items-center gap-1 text-sm font-medium">
                {m.isPrivate && (
                  <Lock
                    aria-label="Private"
                    className="size-3.5 shrink-0 text-white/70"
                  />
                )}
                <span className="truncate">{m.title}</span>
              </span>
              <span className="block truncate text-xs text-white/60">
                {m.createdBy
                  ? `added by ${m.createdBy.displayName}`
                  : "added by a former member"}
              </span>
            </span>
            {m.note && (
              <span
                data-testid="marker-note"
                className="min-w-0 flex-1 truncate text-sm text-white/70"
              >
                {m.note}
              </span>
            )}
          </button>
        </li>
      ))}
      <li>
        <button
          type="button"
          disabled={addDisabled}
          onClick={onAdd}
          className="flex min-h-12 w-full items-center gap-3 rounded-lg border border-dashed border-white/25 bg-transparent px-3 py-2 text-left text-sm font-medium text-white outline-none transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-50"
        >
          <MapPinPlus className="size-4 shrink-0" aria-hidden />
          Add marker
        </button>
      </li>
    </ul>
  );
}
