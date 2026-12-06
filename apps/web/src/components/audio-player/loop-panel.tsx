"use client";

import { useState } from "react";
import { Repeat } from "lucide-react";
import { endOptions, type LoopPoint } from "@greenroom/shared";
import { Button } from "@/components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { PlayerSheet } from "./player-sheet";

type Range = { startId: string; endId: string };

/** Chip that opens the loop drawer; shows the active range in the accent color. */
export function LoopChip({
  active,
  startLabel,
  endLabel,
  open,
  disabled,
  onClick,
}: {
  active: boolean;
  startLabel: string;
  endLabel: string;
  open: boolean;
  disabled?: boolean;
  onClick(): void;
}) {
  return (
    <Button
      type="button"
      variant={active ? "default" : "secondary"}
      data-testid="loop-button"
      aria-expanded={open}
      disabled={disabled}
      onClick={onClick}
      className="h-11 max-w-64"
    >
      <Repeat />
      {active ? (
        <span className="truncate">
          {startLabel} to {endLabel}
        </span>
      ) : (
        "Loop"
      )}
    </Button>
  );
}

/** Loop drawer: pick a range, then start it, or edit and stop the active loop. */
export function LoopSheet({
  points,
  active,
  startId,
  endId,
  defaultRange,
  onChange,
  onStart,
  onStop,
  onClose,
}: {
  points: LoopPoint[];
  active: boolean;
  startId: string;
  endId: string;
  defaultRange: Range;
  onChange(range: Range): void;
  onStart(range: Range): void;
  onStop(): void;
  onClose(): void;
}) {
  // The draft is captured when the sheet mounts; an active loop edits the live range.
  const [draft, setDraft] = useState<Range>(defaultRange);
  const cur = active ? { startId, endId } : draft;
  const setRange = active ? onChange : setDraft;

  const ends = endOptions(points, cur.startId);
  // Trigger text stays on a dark surface regardless of the app theme.
  const triggerClass =
    "w-full border-white/25 bg-white/10 text-white hover:bg-white/15 dark:bg-white/10";

  function changeStart(id: string) {
    const nextEnds = endOptions(points, id);
    const keep = nextEnds.some((p) => p.id === cur.endId);
    setRange({
      startId: id,
      endId: keep ? cur.endId : (nextEnds[0]?.id ?? cur.endId),
    });
  }

  return (
    <PlayerSheet
      title="Loop"
      closeLabel="Close loop"
      testId="loop-sheet"
      onClose={onClose}
    >
      <div className="grid grid-cols-2 gap-2">
        <Select value={cur.startId} onValueChange={changeStart}>
          <SelectTrigger
            aria-label="Loop start"
            data-testid="loop-start"
            className={triggerClass}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-[70]">
            {points
              .filter((p) => endOptions(points, p.id).length > 0)
              .map((p) => (
                <SelectItem key={p.id} value={p.id}>
                  {p.label}
                </SelectItem>
              ))}
          </SelectContent>
        </Select>
        <Select
          value={cur.endId}
          onValueChange={(id) => setRange({ startId: cur.startId, endId: id })}
        >
          <SelectTrigger
            aria-label="Loop end"
            data-testid="loop-end"
            className={triggerClass}
          >
            <SelectValue />
          </SelectTrigger>
          <SelectContent className="z-[70]">
            {ends.map((p) => (
              <SelectItem key={p.id} value={p.id}>
                {p.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {active ? (
        <Button
          type="button"
          variant="destructive"
          data-testid="loop-stop-button"
          onClick={onStop}
          className="h-11 w-full"
        >
          Stop loop
        </Button>
      ) : (
        <Button
          type="button"
          data-testid="loop-start-button"
          onClick={() => onStart(draft)}
          className="h-11 w-full"
        >
          Start loop
        </Button>
      )}
    </PlayerSheet>
  );
}
