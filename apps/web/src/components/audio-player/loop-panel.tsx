"use client";

import { useEffect, useState, type MutableRefObject } from "react";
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
import { cn } from "@/lib/utils";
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
  pickRef,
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
  pickRef: MutableRefObject<((id: string) => void) | null>;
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

  const [nextPick, setNextPick] = useState<"start" | "end">("start");

  function pick(id: string) {
    if (
      nextPick === "end" &&
      endOptions(points, cur.startId).some((p) => p.id === id)
    ) {
      setRange({ startId: cur.startId, endId: id });
      setNextPick("start");
    } else if (endOptions(points, id).length > 0) {
      changeStart(id);
      setNextPick("end");
    }
  }

  // Runs every render so the waveform always calls the latest closure.
  useEffect(() => {
    pickRef.current = pick;
    return () => {
      pickRef.current = null;
    };
  });

  return (
    <PlayerSheet
      title="Loop"
      closeLabel="Close loop"
      testId="loop-sheet"
      onClose={onClose}
    >
      <p data-testid="loop-pick-hint" className="text-xs text-white/60">
        Tap a marker to set the {nextPick}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <Select
          value={cur.startId}
          onValueChange={(id) => {
            changeStart(id);
            setNextPick("end");
          }}
        >
          <SelectTrigger
            aria-label="Loop start"
            data-testid="loop-start"
            className={cn(
              triggerClass,
              nextPick === "start" && "ring-2 ring-white/60",
            )}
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
          onValueChange={(id) => {
            setRange({ startId: cur.startId, endId: id });
            setNextPick("start");
          }}
        >
          <SelectTrigger
            aria-label="Loop end"
            data-testid="loop-end"
            className={cn(
              triggerClass,
              nextPick === "end" && "ring-2 ring-white/60",
            )}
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
