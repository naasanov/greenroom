"use client";

import {
  Fragment,
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  type ReactNode,
} from "react";
import {
  formatChord,
  transposeSheet,
  type PlacedChord,
  type PlacedMark,
  type SheetLine,
} from "@greenroom/shared";
import { cn } from "cn";

export type ChordsTheme = "dark" | "light";

interface Anchor {
  pos: number;
  label: string;
  mark: boolean;
}

const CHORD_GAP = 6;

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
  const rootRef = useRef<HTMLDivElement>(null);
  const lastSize = useRef({ w: -1, h: -1 });
  const anchors = useMemo<Anchor[]>(
    () =>
      [
        ...chords.map((c) => ({
          pos: c.pos,
          label: formatChord(c.chord),
          mark: false,
        })),
        ...(marks ?? []).map((m) => ({
          pos: m.pos,
          label: m.text,
          mark: true,
        })),
      ].sort((a, b) => a.pos - b.pos),
    [chords, marks],
  );

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const run = () => {
      root.style.paddingTop = "0px";
      const anchorEls = root.querySelectorAll<HTMLElement>("[data-anchor]");
      const labelEls = root.querySelectorAll<HTMLElement>("[data-label]");
      const box = root.getBoundingClientRect();
      const rowRight = new Map<number, number>();
      const tops: number[] = [];
      let minTop = 0;
      labelEls.forEach((label, i) => {
        const anchor = anchorEls[i];
        if (!anchor) return;
        const r = anchor.getBoundingClientRect();
        const row = Math.round(r.top);
        const pad = parseFloat(getComputedStyle(label).paddingLeft) || 0;
        let x = r.left - box.left;
        const prevRight = rowRight.get(row);
        if (prevRight !== undefined && x - pad < prevRight + CHORD_GAP) {
          x = prevRight + CHORD_GAP + pad;
        }
        rowRight.set(row, x - pad + label.offsetWidth);
        const top = r.top - box.top - label.offsetHeight - 1;
        label.style.left = `${x}px`;
        tops[i] = top;
        minTop = Math.min(minTop, top);
      });
      const shift = -minTop;
      if (shift > 0) root.style.paddingTop = `${shift}px`;
      labelEls.forEach((label, i) => {
        label.style.top = `${(tops[i] ?? 0) + shift}px`;
        label.style.visibility = "visible";
      });
      const after = root.getBoundingClientRect();
      lastSize.current = { w: after.width, h: after.height };
    };
    run();
    let cancelled = false;
    document.fonts?.ready.then(() => {
      if (!cancelled) run();
    });
    const ro = new ResizeObserver(() => {
      const w = root.clientWidth;
      const h = root.clientHeight;
      const last = lastSize.current;
      if (Math.abs(w - last.w) < 0.5 && Math.abs(h - last.h) < 0.5) return;
      run();
    });
    ro.observe(root);
    return () => {
      cancelled = true;
      ro.disconnect();
    };
  }, [lyrics, anchors, theme]);

  const inline = anchors.filter((a) => a.pos < lyrics.length);
  const trailing = anchors.filter((a) => a.pos >= lyrics.length);
  const body: ReactNode[] = [];
  let cursor = 0;
  inline.forEach((a, i) => {
    const pos = Math.max(a.pos, cursor);
    if (pos > cursor) body.push(lyrics.slice(cursor, pos));
    cursor = pos;
    body.push(<span key={`a${i}`} data-anchor="" />);
  });
  if (cursor < lyrics.length) body.push(lyrics.slice(cursor));
  if (trailing.length > 0 && lyrics.length > 0) body.push(" ");
  trailing.forEach((_, i) => {
    body.push(<span key={`t${i}`} data-anchor="" />);
  });

  return (
    <div
      ref={rootRef}
      data-testid="chords-line"
      className="relative mb-[0.25em] break-inside-avoid"
      style={{ lineHeight: "2.6em" }}
    >
      <span className="whitespace-pre-wrap">{body}</span>
      {/* Chord labels are absolutely placed over their anchors and drawn with ::before so copying copies only lyrics. */}
      {anchors.map((a, i) => (
        <span
          key={i}
          aria-hidden
          data-label=""
          data-chord={a.label}
          style={{ visibility: "hidden" }}
          className={cn(
            "pointer-events-none absolute top-0 left-0 select-none whitespace-nowrap text-[0.8em] leading-[1.3] font-bold before:content-[attr(data-chord)]",
            a.mark
              ? cn(
                  "font-normal",
                  theme === "dark" ? "text-white/70" : "text-zinc-600",
                )
              : cn(
                  "rounded-[0.3em] px-[0.25em] -ml-[0.25em]",
                  theme === "dark"
                    ? "bg-white/10 text-[oklch(0.72_0.13_160)]"
                    : "bg-zinc-100 text-blue-700",
                ),
          )}
        />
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
        "flex break-inside-avoid flex-wrap gap-x-[0.6em] gap-y-[0.4em] mb-[0.4em] font-bold leading-snug",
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
              "rounded-[0.3em] px-[0.3em] leading-[1.3]",
              theme === "dark"
                ? "bg-white/10 text-[oklch(0.72_0.13_160)]"
                : "bg-zinc-100 text-blue-700",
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
  heading?: string;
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
  heading,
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
      {heading ? (
        <h1
          data-testid="stage-title"
          className="font-bold leading-snug break-words"
        >
          {heading}
        </h1>
      ) : null}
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
              className="break-inside-avoid whitespace-pre-wrap leading-snug"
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
