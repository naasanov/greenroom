"use client";

import { Fragment, useDeferredValue, useMemo, useState } from "react";
import {
  highlightPlainText,
  parsePlainText,
  sheetToPlainText,
  type SongChordSheet,
} from "@greenroom/shared";
import { Button } from "@/components/ui/button";
import { useSaveChords } from "@/lib/queries/chords";
import { useResolvedTheme } from "@/lib/theme";
import { ChordSheetView } from "./chord-sheet-view";

const PLACEHOLDER = `[Verse]
G          D
Words go here under the chords
Em         C
Keep going on the next line

Chorus:
C    G
Sing it loud`;

// Shared by the textarea and its highlight layer so their glyphs line up.
const TEXT_METRICS = "px-3.5 py-2.5 font-mono text-sm whitespace-pre";

const TINT = {
  section: "rounded-sm bg-foreground/15",
  chord: "rounded-sm bg-blue-600/20 dark:bg-primary/30",
  plain: undefined,
};

/** A plain textarea over tinted copies of its text. The box around both does
 * the scrolling, so the two layers move as one. */
function HighlightedTextarea({
  value,
  onChange,
}: {
  value: string;
  onChange: (value: string) => void;
}) {
  const lines = useMemo(() => highlightPlainText(value), [value]);
  return (
    <div className="flex min-h-52 flex-col overflow-auto rounded-xl border border-input transition-colors focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 md:min-h-80 md:flex-1 dark:bg-input/30">
      <div className="relative w-max min-w-full flex-[1_0_auto]">
        {/* The extra right padding and trailing space keep the textarea from scrolling itself. */}
        <pre
          aria-hidden
          data-testid="chords-editor-highlight"
          className={`${TEXT_METRICS} pr-8 text-transparent select-none`}
        >
          {lines.map((parts, i) => (
            <Fragment key={i}>
              {i > 0 ? "\n" : null}
              {parts.map((p, j) => (
                <span
                  key={j}
                  data-highlight={p.kind === "plain" ? undefined : p.kind}
                  className={TINT[p.kind]}
                >
                  {p.text}
                </span>
              ))}
            </Fragment>
          ))}{" "}
        </pre>
        <textarea
          data-testid="chords-editor-text"
          aria-label="Chords and lyrics"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={PLACEHOLDER}
          spellCheck={false}
          autoCapitalize="off"
          autoCorrect="off"
          wrap="off"
          className={`${TEXT_METRICS} absolute inset-0 size-full resize-none overflow-hidden bg-transparent outline-none placeholder:text-muted-foreground`}
        />
      </div>
    </div>
  );
}

/** Fullscreen plain-text chord editor: editor left and live preview right on md+, stacked below. */
export function ChordsEditor({
  bandId,
  songId,
  title,
  existing,
  onClose,
}: {
  bandId: string;
  songId: string;
  title: string;
  existing: SongChordSheet | null;
  onClose: () => void;
}) {
  const [text, setText] = useState(() =>
    existing ? sheetToPlainText(existing.sheet) : "",
  );
  const save = useSaveChords(bandId, songId);
  const appTheme = useResolvedTheme();
  const deferred = useDeferredValue(text);
  const preview = useMemo(() => parsePlainText(deferred), [deferred]);
  const empty = text.trim() === "";

  return (
    <div
      data-testid="chords-editor"
      className="fixed inset-0 z-50 flex flex-col bg-background text-foreground"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2">
        <div className="min-w-0">
          <h1 className="truncate text-sm font-semibold">
            {existing ? "Edit chords" : "Write chords"}
          </h1>
          <p className="truncate text-xs text-muted-foreground">{title}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            data-testid="chords-editor-cancel"
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            data-testid="chords-editor-save"
            disabled={empty || save.isPending}
            onClick={() => save.mutate(text, { onSuccess: onClose })}
          >
            {save.isPending ? "Saving..." : "Save"}
          </Button>
        </div>
      </div>
      <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto md:grid-cols-2 md:overflow-hidden">
        <div
          data-testid="chords-editor-pane"
          className="flex flex-col gap-3 p-4 md:min-h-0 md:overflow-y-auto md:border-r"
        >
          <p className="text-sm text-muted-foreground">
            Put chords on the line above the lyrics. Section names like [Verse]
            or Chorus: go on their own line.
          </p>
          <HighlightedTextarea value={text} onChange={setText} />
          {save.isError ? (
            <p role="alert" className="text-sm text-destructive">
              Could not save the chords. Please try again.
            </p>
          ) : null}
        </div>
        <div
          data-testid="chords-editor-preview-pane"
          className="flex flex-col gap-3 p-4 md:min-h-0 md:overflow-y-auto"
        >
          <p className="text-xs font-medium text-muted-foreground">Preview</p>
          <div
            data-testid="chords-editor-preview"
            className="overflow-x-auto rounded-xl border bg-card p-3"
          >
            {empty ? (
              <p className="text-sm text-muted-foreground">
                Nothing to preview yet.
              </p>
            ) : (
              <ChordSheetView
                sheet={preview}
                semitones={0}
                preferFlats={false}
                fontSize={14}
                lyricsOnly={false}
                theme={appTheme}
                twoColumns={false}
              />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
