"use client";

import { useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
} from "lucide-react";
import {
  AUDIO_MARKER_NOTE_MAX,
  AUDIO_MARKER_TITLE_MAX,
  type AudioMarker,
  type UpdateAudioMarker,
} from "@greenroom/shared";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { formatTime } from "./format-time";
import { parseTime } from "./parse-time";
import { PlayerSheet } from "./player-sheet";

export { parseTime };

const PERSIST_DEBOUNCE_MS = 400;

const NUDGES = [
  {
    label: "1s",
    aria: "Nudge back 1 second",
    delta: -1000,
    Icon: ChevronsLeft,
  },
  {
    label: "0.1s",
    aria: "Nudge back 0.1 seconds",
    delta: -100,
    Icon: ChevronLeft,
  },
  {
    label: "0.1s",
    aria: "Nudge forward 0.1 seconds",
    delta: 100,
    Icon: ChevronRight,
  },
  {
    label: "1s",
    aria: "Nudge forward 1 second",
    delta: 1000,
    Icon: ChevronsRight,
  },
] as const;

const btn =
  "inline-flex min-h-11 items-center justify-center rounded-lg bg-white/10 px-3 text-sm font-medium text-white outline-none transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-50";
const field =
  "h-11 w-full rounded-lg border border-white/20 bg-white/10 px-3 text-base text-white outline-none placeholder:text-white/40 focus-visible:ring-2 focus-visible:ring-white/60";
const noteField =
  "min-h-[4.5rem] max-h-40 w-full resize-none rounded-lg border border-white/20 bg-white/10 px-3 py-2 text-base text-white outline-none placeholder:text-white/40 focus-visible:ring-2 focus-visible:ring-white/60 [field-sizing:content]";

/** Bottom panel for editing one marker; sits inside the viewer, not a portal. */
export function MarkerSheet({
  marker,
  durationMs,
  onNudge,
  onChange,
  onDelete,
  onClose,
  saving,
  isMine,
  focusTitle = false,
  moveRef,
}: {
  marker: AudioMarker;
  durationMs: number;
  onNudge(positionMs: number): void;
  onChange(patch: UpdateAudioMarker): void;
  onDelete(): void;
  onClose(): void;
  saving: boolean;
  isMine: boolean;
  focusTitle?: boolean;
  moveRef?: React.MutableRefObject<
    ((ms: number, done: boolean) => void) | null
  >;
}) {
  const [title, setTitle] = useState(marker.title);
  const [note, setNote] = useState(marker.note);
  const [timeText, setTimeText] = useState(formatTime(marker.positionMs, true));
  const [timeError, setTimeError] = useState(false);
  const [confirming, setConfirming] = useState(false);

  // The position the user has steered to; the server value only seeds it.
  const posRef = useRef(marker.positionMs);
  const dirtyPos = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const noteFocused = useRef(false);
  const noteRef = useRef(marker.note);
  const savedNote = useRef(marker.note);
  const titleFocused = useRef(false);
  const titleInput = useRef<HTMLInputElement>(null);
  const timeFocused = useRef(false);
  const onChangeRef = useRef(onChange);
  const titleRef = useRef(title);
  const timeTextRef = useRef(timeText);
  const savedTitle = useRef(marker.title);
  const deleted = useRef(false);
  const finishRef = useRef<() => void>(() => {});
  useEffect(() => {
    onChangeRef.current = onChange;
    titleRef.current = title;
    timeTextRef.current = timeText;
  });

  // A sheet opened on a new marker starts with its title selected for typing.
  useEffect(() => {
    if (!focusTitle) return;
    titleInput.current?.focus();
    titleInput.current?.select();
  }, [focusTitle]);

  // Follow bandmates' edits to this marker unless the user is mid-edit.
  useEffect(() => {
    savedTitle.current = marker.title;
    if (!titleFocused.current) setTitle(marker.title);
  }, [marker.title]);
  useEffect(() => {
    savedNote.current = marker.note;
    if (!noteFocused.current) {
      noteRef.current = marker.note;
      setNote(marker.note);
    }
  }, [marker.note]);
  useEffect(() => {
    if (dirtyPos.current) return;
    posRef.current = marker.positionMs;
    if (!timeFocused.current) {
      setTimeText(formatTime(marker.positionMs, true));
      setTimeError(false);
    }
  }, [marker.positionMs]);

  const flushNote = () => {
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = null;
    const n = noteRef.current.trim();
    if (n !== savedNote.current) {
      savedNote.current = n;
      onChangeRef.current({ note: n });
    }
  };

  const flush = () => {
    flushNote();
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (dirtyPos.current) {
      dirtyPos.current = false;
      onChangeRef.current({ positionMs: posRef.current });
    }
  };
  // Closing (even via Escape mid-edit) persists pending position, title and time.
  useEffect(() => () => finishRef.current(), []);

  const schedulePersist = () => {
    dirtyPos.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(flush, PERSIST_DEBOUNCE_MS);
  };

  const changeNote = (value: string) => {
    noteRef.current = value;
    setNote(value);
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = setTimeout(flushNote, PERSIST_DEBOUNCE_MS);
  };

  const setPosition = (ms: number) => {
    posRef.current = ms;
    setTimeText(formatTime(ms, true));
    setTimeError(false);
  };

  const nudge = (delta: number) => {
    const next = Math.min(
      durationMs,
      Math.max(0, Math.round((posRef.current + delta) / 100) * 100),
    );
    setPosition(next);
    onNudge(next);
    schedulePersist();
  };

  const commitTitle = () => {
    titleFocused.current = false;
    const t = titleRef.current.trim();
    if (!t) {
      setTitle(savedTitle.current);
      return;
    }
    setTitle(t);
    if (t !== savedTitle.current) {
      savedTitle.current = t;
      onChangeRef.current({ title: t });
    }
  };

  const commitTime = () => {
    timeFocused.current = false;
    const ms = parseTime(timeTextRef.current);
    if (ms === null || ms < 0 || ms > durationMs) {
      setTimeError(true);
      return;
    }
    setTimeError(false);
    if (ms === posRef.current && !dirtyPos.current) {
      setTimeText(formatTime(ms, true));
      return;
    }
    setPosition(ms);
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    dirtyPos.current = false;
    onChangeRef.current({ positionMs: ms });
  };

  // Runs on unmount; a deleted marker has nothing left to save.
  const finish = () => {
    if (deleted.current) return;
    if (titleFocused.current) commitTitle();
    if (timeFocused.current) commitTime();
    flush();
  };

  useEffect(() => {
    finishRef.current = finish;
  });

  // Lets the waveform drag handle drive this sheet's position state.
  useEffect(() => {
    if (!moveRef) return;
    moveRef.current = (ms, done) => {
      const next = Math.min(
        durationMs,
        Math.max(0, Math.round(ms / 100) * 100),
      );
      setPosition(next);
      if (done) {
        onNudge(next);
        schedulePersist();
      }
    };
    return () => {
      moveRef.current = null;
    };
  });

  const handleDelete = () => {
    deleted.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (noteTimer.current) clearTimeout(noteTimer.current);
    noteTimer.current = null;
    dirtyPos.current = false;
    onDelete();
  };

  const enterKey = (e: React.KeyboardEvent, commit: () => void) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    commit();
  };

  return (
    <PlayerSheet
      title="Edit marker"
      closeLabel="Close marker"
      testId="marker-sheet"
      onClose={onClose}
    >
      <div className="grid grid-cols-[1fr_7rem] gap-2">
        <label className="flex flex-col gap-1 text-xs text-white/70">
          Marker title
          <input
            ref={titleInput}
            className={field}
            value={title}
            maxLength={AUDIO_MARKER_TITLE_MAX}
            onChange={(e) => setTitle(e.target.value)}
            onFocus={() => (titleFocused.current = true)}
            onBlur={commitTitle}
            onKeyDown={(e) => enterKey(e, commitTitle)}
          />
        </label>
        <label className="flex flex-col gap-1 text-xs text-white/70">
          Marker time
          <input
            className={field}
            inputMode="decimal"
            value={timeText}
            aria-invalid={timeError}
            onChange={(e) => {
              setTimeText(e.target.value);
              setTimeError(false);
            }}
            onFocus={() => (timeFocused.current = true)}
            onBlur={commitTime}
            onKeyDown={(e) => enterKey(e, commitTime)}
          />
        </label>
      </div>
      {timeError && (
        <p role="alert" className="-mt-1 text-xs text-red-300">
          Enter a time between 0:00 and {formatTime(durationMs, true)}.
        </p>
      )}

      <div className="grid grid-cols-4 gap-2">
        {NUDGES.map((n) => (
          <button
            key={n.aria}
            type="button"
            aria-label={n.aria}
            className={`${btn} tabular-nums`}
            onClick={() => nudge(n.delta)}
          >
            <span className="relative">
              {n.label}
              <n.Icon
                aria-hidden
                className={cn(
                  "absolute top-1/2 size-4 -translate-y-1/2",
                  n.delta < 0 ? "right-full mr-1" : "left-full ml-1",
                )}
              />
            </span>
          </button>
        ))}
      </div>

      <label className="flex flex-col gap-1 text-xs text-white/70">
        Note
        <textarea
          className={noteField}
          rows={3}
          placeholder="Add a note"
          value={note}
          maxLength={AUDIO_MARKER_NOTE_MAX}
          onChange={(e) => changeNote(e.target.value)}
          onFocus={() => (noteFocused.current = true)}
          onBlur={() => {
            noteFocused.current = false;
            flushNote();
          }}
        />
      </label>

      {isMine && (
        <div className="flex min-h-11 items-center justify-between gap-2">
          <label htmlFor="marker-private" className="text-sm text-white">
            Only visible to me
          </label>
          <Switch
            id="marker-private"
            checked={marker.isPrivate}
            onCheckedChange={(v) => onChange({ isPrivate: v })}
            className="data-unchecked:bg-white/30"
          />
        </div>
      )}

      <div className="flex items-center justify-between gap-2">
        <span className="text-xs text-white/60" aria-live="polite">
          {saving ? "Saving..." : ""}
        </span>
        {confirming ? (
          <div className="flex flex-col items-end gap-2">
            <span className="text-sm">Delete this marker?</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className={btn}
                onClick={() => setConfirming(false)}
              >
                Cancel
              </button>
              <button
                type="button"
                data-testid="marker-delete-confirm"
                className="inline-flex min-h-11 items-center justify-center rounded-lg bg-red-600 px-3 text-sm font-medium text-white outline-none hover:bg-red-500 focus-visible:ring-2 focus-visible:ring-white/60"
                onClick={handleDelete}
              >
                Confirm delete
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            className="inline-flex min-h-11 items-center justify-center rounded-lg px-3 text-sm font-medium text-red-300 outline-none hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60"
            onClick={() => setConfirming(true)}
          >
            Delete marker
          </button>
        )}
      </div>
    </PlayerSheet>
  );
}
