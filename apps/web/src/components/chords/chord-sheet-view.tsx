"use client";

import { Fragment, memo, useMemo } from "react";
import {
  formatChord,
  transposeSheet,
  type PlacedChord,
  type PlacedMark,
  type SheetLine,
} from "@greenroom/shared";
import { cn } from "cn";

export type ChordsTheme = "dark" | "light";

interface Piece {
  text: string;
  chord: string | null;
  mark?: boolean;
}

/** Splits a lyric line into words, attaching each chord to the word it starts in. */
function toGroups(
  lyrics: string,
  chords: PlacedChord[],
  marks: PlacedMark[] = [],
): Piece[][] {
  const sorted = [
    ...chords.map((c) => ({
      pos: c.pos,
      label: formatChord(c.chord),
      mark: false,
    })),
    ...marks.map((m) => ({ pos: m.pos, label: m.text, mark: true })),
  ].sort((a, b) => a.pos - b.pos);
  const pieces: Piece[] = [];
  const push = (text: string, chord: string | null, mark = false) => {
    if (text || chord) pieces.push({ text, chord, mark });
  };
  const words = (slice: string, firstChord: string | null, mark = false) => {
    const parts = slice.match(/\s*\S+\s*|\s+/g) ?? [];
    if (parts.length === 0) return push("", firstChord, mark);
    parts.forEach((p, i) =>
      push(p, i === 0 ? firstChord : null, i === 0 && mark),
    );
  };
  if (sorted.length === 0 || sorted[0].pos > 0) {
    words(lyrics.slice(0, sorted[0]?.pos ?? lyrics.length), null);
  }
  sorted.forEach((c, i) => {
    const end = sorted[i + 1]?.pos ?? lyrics.length;
    words(lyrics.slice(Math.min(c.pos, lyrics.length), end), c.label, c.mark);
  });
  const groups: Piece[][] = [];
  let current: Piece[] = [];
  for (const p of pieces) {
    current.push(p);
    if (/\s$/.test(p.text) || p.text === "") {
      groups.push(current);
      current = [];
    }
  }
  if (current.length) groups.push(current);
  return groups;
}

function ChordedLine({
  lyrics,
  chords,
  marks,
  theme,
}: {
  lyrics: string;
  chords: PlacedChord[];
  marks?: PlacedMark[];
  theme: ChordsTheme;
}) {
  const groups = useMemo(
    () => toGroups(lyrics, chords, marks),
    [lyrics, chords, marks],
  );
  return (
    <div className="break-inside-avoid leading-tight" data-testid="chords-line">
      {/* Chords render as ::before pills so copying a line copies only its lyrics. */}
      {groups.map((group, gi) => (
        <span key={gi} className="inline-block whitespace-nowrap align-top">
          {group.map((p, pi) => (
            <span
              key={pi}
              data-chord={p.chord ?? ""}
              className={cn(
                "inline-block align-top whitespace-pre",
                "before:table before:mb-[0.15em] before:h-[1.45em] before:rounded-[0.3em] before:border before:border-transparent before:leading-[1.3] before:font-bold before:whitespace-pre before:content-[attr(data-chord)]",
                p.chord && !p.mark && "before:mr-[0.4em] before:px-[0.3em]",
                p.chord &&
                  !p.mark &&
                  (theme === "dark"
                    ? "before:border-white/20 before:bg-white/10 before:text-[oklch(0.72_0.13_160)]"
                    : "before:border-zinc-300 before:bg-zinc-100 before:text-blue-700"),
                p.mark &&
                  cn(
                    "before:mr-[0.4em] before:font-normal",
                    theme === "dark"
                      ? "before:text-white/70"
                      : "before:text-zinc-600",
                  ),
              )}
            >
              {p.text || " "}
            </span>
          ))}
        </span>
      ))}
    </div>
  );
}

function ChordOnlyLine({
  chords,
  marks,
  theme,
}: {
  chords: PlacedChord[];
  marks?: PlacedMark[];
  theme: ChordsTheme;
}) {
  const sorted = [
    ...chords.map((c) => ({ pos: c.pos, chord: c.chord, mark: null })),
    ...(marks ?? []).map((m) => ({ pos: m.pos, chord: null, mark: m.text })),
  ].sort((a, b) => a.pos - b.pos);
  return (
    <div
      className={cn(
        "flex break-inside-avoid flex-wrap gap-x-[0.6em] gap-y-[0.3em] font-bold leading-snug",
      )}
    >
      {sorted.map((p, i) =>
        p.chord === null ? (
          <span
            key={i}
            className={cn(
              "font-normal leading-[1.3]",
              theme === "dark" ? "text-white/70" : "text-zinc-600",
            )}
          >
            {p.mark}
          </span>
        ) : (
          <span
            key={i}
            className={cn(
              "rounded-[0.3em] border px-[0.3em] leading-[1.3]",
              theme === "dark"
                ? "border-white/20 bg-white/10 text-[oklch(0.72_0.13_160)]"
                : "border-zinc-300 bg-zinc-100 text-blue-700",
            )}
          >
            {formatChord(p.chord)}
          </span>
        ),
      )}
    </div>
  );
}

interface ChordSheetViewProps {
  sheet: { version: 1; lines: SheetLine[] };
  /** Semitones applied to every chord. */
  semitones: number;
  preferFlats?: boolean;
  fontSize: number;
  lyricsOnly: boolean;
  theme: ChordsTheme;
  twoColumns: boolean;
}

/** Renders a chord sheet with chords above the lyric fragment they belong to. */
export const ChordSheetView = memo(function ChordSheetView({
  sheet,
  semitones,
  preferFlats,
  fontSize,
  lyricsOnly,
  theme,
  twoColumns,
}: ChordSheetViewProps) {
  const shown = useMemo(
    () => transposeSheet(sheet, semitones, preferFlats),
    [sheet, semitones, preferFlats],
  );
  const size = lyricsOnly ? fontSize * 1.15 : fontSize;
  return (
    <div
      data-testid="chords-sheet"
      className={cn(
        "max-w-full break-words",
        twoColumns && "columns-2 gap-10",
        theme === "dark" ? "text-white" : "text-zinc-900",
      )}
      style={{ fontSize: size }}
    >
      {shown.lines.map((line, i) => {
        if (line.kind === "section") {
          return (
            <div
              key={i}
              data-section={i}
              data-testid="chords-section"
              className={cn(
                "mt-[1.1em] mb-[0.35em] inline-block break-inside-avoid break-after-avoid scroll-mt-24 rounded-md px-[0.6em] py-[0.1em] text-[0.7em] font-bold uppercase tracking-wider",
                theme === "dark"
                  ? "bg-white/15 text-white"
                  : "bg-zinc-900/10 text-zinc-900",
              )}
            >
              {line.label}
            </div>
          );
        }
        if (line.kind === "text") {
          return line.text === "" ? (
            <div key={i} className="h-[0.7em]" />
          ) : (
            <div
              key={i}
              className="break-inside-avoid whitespace-pre-wrap font-mono text-[0.85em] leading-snug opacity-80"
            >
              {line.text}
            </div>
          );
        }
        if (lyricsOnly) {
          return line.lyrics.trim() === "" ? null : (
            <div
              key={i}
              className="break-inside-avoid whitespace-pre-wrap leading-snug"
            >
              {line.lyrics}
            </div>
          );
        }
        return (
          <Fragment key={i}>
            {line.lyrics.trim() === "" ? (
              <ChordOnlyLine
                chords={line.chords}
                marks={line.marks}
                theme={theme}
              />
            ) : (
              <ChordedLine
                lyrics={line.lyrics}
                chords={line.chords}
                marks={line.marks}
                theme={theme}
              />
            )}
          </Fragment>
        );
      })}
    </div>
  );
});
