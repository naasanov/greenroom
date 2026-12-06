"use client";

import {
  ArrowLeft,
  ExternalLink,
  Maximize2,
  Pause,
  Play,
  Settings2,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type TouchEvent,
} from "react";
import {
  prefersFlats,
  sheetSections,
  transposeKey,
  type SongChordSheet,
} from "@greenroom/shared";
import { cn } from "cn";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useWakeLock } from "@/components/media/upload/use-wake-lock";
import { useSetBandTranspose } from "@/lib/queries/chords";
import { ChordSheetView } from "./chord-sheet-view";
import { useAutoScroll } from "./use-auto-scroll";
import { ReaderDrawer, ReaderStepper } from "./reader-drawer";
import {
  FONT_MAX,
  FONT_MIN,
  foldSemitones,
  useReaderPrefs,
} from "./use-reader-prefs";

const SPEEDS = [0.5, 0.75, 1, 1.25, 1.5, 2];
const MAX_CAPO = 11;

export interface ChordsReaderProps {
  bandId: string;
  songId: string;
  title: string;
  heading?: string;
  artist: string | null;
  durationSeconds: number | null;
  sheet: SongChordSheet;
  variant: "page" | "embedded";
  onClose?: () => void;
  /** Shows a fullscreen button in the header when set. */
  onFullscreen?: () => void;
}

function nearestScroller(el: HTMLElement | null): HTMLElement | null {
  for (let p = el?.parentElement; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === "auto" || oy === "scroll") && p.scrollHeight > p.clientHeight)
      return p;
  }
  return (document.scrollingElement as HTMLElement | null) ?? null;
}

const fmt = (n: number) => (n > 0 ? `+${n}` : `${n}`);

function Btn({
  theme,
  active,
  className,
  children,
  ...props
}: {
  theme: "dark" | "light";
  active?: boolean;
} & React.ComponentProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        "inline-flex h-11 min-w-11 shrink-0 items-center justify-center gap-1 rounded-lg px-2.5 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-sky-400 active:opacity-70 disabled:opacity-40",
        theme === "dark"
          ? "bg-white/10 text-white hover:bg-white/20"
          : "bg-zinc-900/10 text-zinc-900 hover:bg-zinc-900/20",
        active && (theme === "dark" ? "bg-white/30" : "bg-zinc-900/30"),
        className,
      )}
    >
      {children}
    </button>
  );
}

function Sep({ theme }: { theme: "dark" | "light" }) {
  return (
    <span
      aria-hidden
      className={cn(
        "mx-0.5 h-6 w-px shrink-0",
        theme === "dark" ? "bg-white/20" : "bg-zinc-900/20",
      )}
    />
  );
}

/** Phone-first chord reader: zoom, two-layer transpose, capo, auto-scroll, themes. */
export function ChordsReader({
  bandId,
  songId,
  title,
  heading,
  artist,
  durationSeconds,
  sheet,
  variant,
  onClose,
  onFullscreen,
}: ChordsReaderProps) {
  const prefs = useReaderPrefs(songId, sheet.capo ?? 0);
  const { theme, fontSize, lyricsOnly } = prefs;
  const setBandKey = useSetBandTranspose(bandId, songId);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [landscape, setLandscape] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const page = variant === "page";

  useWakeLock(true);

  useEffect(() => {
    const mq = window.matchMedia(
      "(orientation: landscape) and (max-height: 500px)",
    );
    const sync = () => setLandscape(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  const getScroller = useCallback(
    () => (page ? scrollRef.current : nearestScroller(rootRef.current)),
    [page],
  );
  const speedMultiplier = prefs.speed;
  const getSpeed = useCallback(() => {
    const el = getScroller();
    const range = el ? el.scrollHeight - el.clientHeight : 0;
    const base =
      durationSeconds && durationSeconds > 0 && range > 0
        ? Math.min(150, Math.max(6, range / durationSeconds))
        : 25;
    return base * speedMultiplier;
  }, [getScroller, durationSeconds, speedMultiplier]);
  const auto = useAutoScroll({ getScroller, getSpeed });

  const bandOffset = sheet.bandTranspose + prefs.transpose;
  const displayOffset = bandOffset - prefs.capo;
  const soundingKey = sheet.key ? transposeKey(sheet.key, bandOffset) : null;
  // Undefined lets each chord pick its own spelling when the sheet has no key.
  const flats = sheet.key
    ? prefersFlats(transposeKey(sheet.key, displayOffset))
    : undefined;
  const sections = useMemo(() => sheetSections(sheet.sheet), [sheet.sheet]);

  // Two-finger pinch zooms the text; one-finger gestures are left to the page.
  const pinch = useRef<{ dist: number; size: number } | null>(null);
  const touchDist = (e: TouchEvent) =>
    Math.hypot(
      e.touches[0].clientX - e.touches[1].clientX,
      e.touches[0].clientY - e.touches[1].clientY,
    );
  const onTouchStart = (e: TouchEvent) => {
    pinch.current =
      e.touches.length === 2 ? { dist: touchDist(e), size: fontSize } : null;
  };
  const onTouchMove = (e: TouchEvent) => {
    if (e.touches.length !== 2 || !pinch.current) return;
    prefs.setFontSize((pinch.current.size * touchDist(e)) / pinch.current.dist);
  };

  const jump = (index: number) => {
    const target = rootRef.current?.querySelector(`[data-section="${index}"]`);
    target?.scrollIntoView({ block: "start", behavior: "smooth" });
  };

  const confirmBandKey = () => {
    setBandKey.mutate(foldSemitones(bandOffset), {
      onSuccess: () => prefs.setTranspose(0),
    });
    setConfirmOpen(false);
  };

  const dark = theme === "dark";
  const muted = dark ? "text-white/60" : "text-zinc-900/60";
  const bar = dark
    ? "bg-zinc-950 border-white/15"
    : "bg-zinc-100 border-zinc-300";

  const showTitle = page || !!onClose;
  const header: ReactNode = (
    <header
      className={cn(
        "shrink-0 border-b px-2 pb-2",
        page ? "pt-[max(0.5rem,env(safe-area-inset-top))]" : "pt-2",
        !page && "sticky top-0 z-10",
        bar,
      )}
    >
      <div className={cn("flex items-center gap-1", !showTitle && "hidden")}>
        {onClose && (
          <Btn
            theme={theme}
            aria-label="Back"
            data-testid="chords-back"
            onClick={onClose}
          >
            <ArrowLeft className="size-5" />
          </Btn>
        )}
        <div className="min-w-0 flex-1 px-1">
          <h1 className="truncate text-base font-semibold leading-tight">
            {title}
          </h1>
          <p className={cn("truncate text-xs", muted)}>
            {[
              artist,
              soundingKey && `Key ${soundingKey}`,
              sheet.capo ? `Original: capo ${sheet.capo}` : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        {sheet.sourceUrl && (
          <a
            href={sheet.sourceUrl}
            target="_blank"
            rel="noreferrer"
            aria-label="Open on Ultimate Guitar"
            data-testid="chords-open-source"
            className={cn(
              "inline-flex h-11 min-w-11 shrink-0 items-center justify-center rounded-lg px-2.5 outline-none focus-visible:ring-2 focus-visible:ring-sky-400 active:opacity-70",
              theme === "dark"
                ? "bg-white/10 text-white hover:bg-white/20"
                : "bg-zinc-900/10 text-zinc-900 hover:bg-zinc-900/20",
            )}
          >
            <ExternalLink className="size-5" />
          </a>
        )}
        {onFullscreen && (
          <Btn
            theme={theme}
            aria-label="Open full screen"
            data-testid="chords-fullscreen"
            onClick={onFullscreen}
          >
            <Maximize2 className="size-5" />
          </Btn>
        )}
      </div>
      {sections.length > 0 && (
        <nav
          aria-label="Jump to section"
          className="mt-1.5 flex gap-1.5 overflow-x-auto pb-0.5"
        >
          {sections.map((s) => (
            <button
              key={s.lineIndex}
              type="button"
              data-testid="chords-section-chip"
              onClick={() => jump(s.lineIndex)}
              className={cn(
                "h-8 shrink-0 rounded-full px-3 text-xs font-semibold",
                dark
                  ? "bg-white/10 text-white hover:bg-white/20"
                  : "bg-zinc-900/10 text-zinc-900 hover:bg-zinc-900/20",
              )}
            >
              {s.label}
            </button>
          ))}
        </nav>
      )}
    </header>
  );

  const body = (
    <div
      ref={scrollRef}
      className={cn(
        "touch-pan-x touch-pan-y px-4 py-4",
        page && "min-h-0 flex-1 overflow-y-auto overscroll-contain",
      )}
      onTouchStart={onTouchStart}
      onTouchMove={onTouchMove}
      onClick={() => auto.state !== "idle" && auto.pause()}
    >
      <ChordSheetView
        heading={heading}
        sheet={sheet.sheet}
        semitones={displayOffset}
        preferFlats={flats}
        fontSize={fontSize}
        lyricsOnly={lyricsOnly}
        theme={theme}
        twoColumns={landscape}
      />
      <div className="h-[60vh]" aria-hidden />
    </div>
  );

  const [panel, setPanel] = useState<"speed" | "key" | "capo" | "zoom" | null>(
    null,
  );
  const toggle = (p: "speed" | "key" | "capo" | "zoom") =>
    setPanel((cur) => (cur === p ? null : p));
  const closePanel = () => setPanel(null);

  const defaultCapo = sheet.capo ?? 0;
  const speedIdx = SPEEDS.indexOf(speedMultiplier);
  const curSpeedIdx = speedIdx >= 0 ? speedIdx : SPEEDS.indexOf(1);
  const zoomText = `${Math.round((fontSize / 20) * 100)}%`;
  const resetBtn = cn(
    "min-h-11 w-full rounded-lg text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-sky-400",
    dark
      ? "bg-white/10 hover:bg-white/20"
      : "bg-zinc-900/10 hover:bg-zinc-900/20",
  );

  const trigger = (
    p: "speed" | "key" | "capo" | "zoom",
    label: string,
    testId: string,
    value: ReactNode,
  ) => (
    <Btn
      theme={theme}
      aria-expanded={panel === p}
      data-testid={testId}
      active={panel === p}
      onClick={() => toggle(p)}
    >
      <span>{label}</span>
      <span className="tabular-nums">{value}</span>
    </Btn>
  );

  const drawer =
    panel === "speed" ? (
      <ReaderDrawer
        title="Auto-scroll speed"
        theme={theme}
        testId="chords-panel-speed"
        onClose={closePanel}
      >
        <ReaderStepper
          theme={theme}
          readout={`${speedMultiplier}x`}
          decLabel="Slower"
          incLabel="Faster"
          decTestId="chords-speed-down"
          incTestId="chords-speed-up"
          readoutTestId="chords-speed-readout"
          decDisabled={curSpeedIdx <= 0}
          incDisabled={curSpeedIdx >= SPEEDS.length - 1}
          onDec={() => prefs.setSpeed(SPEEDS[curSpeedIdx - 1])}
          onInc={() => prefs.setSpeed(SPEEDS[curSpeedIdx + 1])}
          resetLabel="Reset speed"
          resetTestId="chords-speed-reset"
          onReset={() => prefs.setSpeed(1)}
          resetDisabled={speedMultiplier === 1}
        />
      </ReaderDrawer>
    ) : panel === "key" ? (
      <ReaderDrawer
        title="Key"
        theme={theme}
        testId="chords-panel-key"
        onClose={closePanel}
      >
        <ReaderStepper
          theme={theme}
          readout={soundingKey ?? fmt(prefs.transpose)}
          sub={
            prefs.transpose !== 0
              ? `${fmt(prefs.transpose)} from band key`
              : "Band key"
          }
          decLabel="Transpose down"
          incLabel="Transpose up"
          decTestId="chords-transpose-down"
          incTestId="chords-transpose-up"
          readoutTestId="chords-key-readout"
          onDec={() => prefs.setTranspose(prefs.transpose - 1)}
          onInc={() => prefs.setTranspose(prefs.transpose + 1)}
          resetLabel="Reset to band key"
          resetTestId="chords-transpose-reset"
          onReset={prefs.resetTranspose}
          resetDisabled={prefs.transpose === 0}
        />
        {prefs.transpose !== 0 && (
          <button
            type="button"
            data-testid="chords-set-band-key"
            className={resetBtn}
            onClick={() => setConfirmOpen(true)}
          >
            Set as band key
          </button>
        )}
      </ReaderDrawer>
    ) : panel === "capo" ? (
      <ReaderDrawer
        title="Capo"
        theme={theme}
        testId="chords-panel-capo"
        onClose={closePanel}
      >
        <ReaderStepper
          theme={theme}
          readout={prefs.capo === 0 ? "None" : `Capo ${prefs.capo}`}
          sub={sheet.capo ? `Original: capo ${sheet.capo}` : undefined}
          decLabel="Capo down"
          incLabel="Capo up"
          decTestId="chords-capo-down"
          incTestId="chords-capo-up"
          readoutTestId="chords-capo-readout"
          decDisabled={prefs.capo <= 0}
          incDisabled={prefs.capo >= MAX_CAPO}
          onDec={() => prefs.setCapo(prefs.capo - 1)}
          onInc={() => prefs.setCapo(prefs.capo + 1)}
          resetLabel="Reset capo"
          resetTestId="chords-capo-reset"
          onReset={() => prefs.setCapo(defaultCapo)}
          resetDisabled={prefs.capo === defaultCapo}
        />
      </ReaderDrawer>
    ) : panel === "zoom" ? (
      <ReaderDrawer
        title="Text size"
        theme={theme}
        testId="chords-panel-zoom"
        onClose={closePanel}
      >
        <ReaderStepper
          theme={theme}
          readout={zoomText}
          decLabel="Smaller text"
          incLabel="Larger text"
          decTestId="chords-zoom-out"
          incTestId="chords-zoom-in"
          readoutTestId="chords-zoom-readout"
          decDisabled={fontSize <= FONT_MIN}
          incDisabled={fontSize >= FONT_MAX}
          onDec={() => prefs.setFontSize(fontSize - 2)}
          onInc={() => prefs.setFontSize(fontSize + 2)}
          resetLabel="Reset text size"
          resetTestId="chords-zoom-reset"
          onReset={() => prefs.setFontSize(20)}
          resetDisabled={fontSize === 20}
        />
      </ReaderDrawer>
    ) : null;

  const controls = (
    <div className={cn("relative shrink-0", !page && "sticky bottom-0 z-10")}>
      {drawer}
      <div
        className={cn(
          "relative z-10 flex items-center gap-1.5 overflow-x-auto border-t px-2 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]",
          bar,
        )}
        role="toolbar"
        aria-label="Reader controls"
      >
        <Btn
          theme={theme}
          aria-label={
            auto.state === "idle" ? "Start auto-scroll" : "Pause auto-scroll"
          }
          data-testid="chords-autoscroll"
          data-state={auto.state}
          active={auto.state !== "idle"}
          onClick={auto.toggle}
        >
          {auto.state === "idle" ? (
            <Play className="size-5" />
          ) : (
            <Pause className="size-5" />
          )}
        </Btn>
        <Sep theme={theme} />
        {trigger(
          "speed",
          "Speed",
          "chords-speed-button",
          `${speedMultiplier}x`,
        )}
        {trigger(
          "key",
          "Key",
          "chords-key-button",
          <>
            {soundingKey ?? fmt(prefs.transpose)}
            {prefs.transpose !== 0 && (
              <span className={"ml-1 text-xs"}>{fmt(prefs.transpose)}</span>
            )}
          </>,
        )}
        {trigger("capo", "Capo", "chords-capo-button", prefs.capo)}
        {trigger("zoom", "Zoom", "chords-zoom-button", zoomText)}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Btn
              theme={theme}
              aria-label="Reader settings"
              data-testid="chords-settings"
              className="ml-auto"
            >
              <Settings2 className="size-5" />
            </Btn>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" side="top" className="w-52">
            <DropdownMenuCheckboxItem
              checked={lyricsOnly}
              onCheckedChange={(v) => prefs.setLyricsOnly(v === true)}
              data-testid="chords-lyrics-only"
            >
              Lyrics only
            </DropdownMenuCheckboxItem>
            <DropdownMenuCheckboxItem
              checked={dark}
              onCheckedChange={(v) =>
                prefs.setTheme(v === true ? "dark" : "light")
              }
              data-testid="chords-theme"
            >
              Dark mode
            </DropdownMenuCheckboxItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );

  return (
    <div
      ref={rootRef}
      data-testid="chords-reader"
      data-theme={theme}
      className={cn(
        "flex flex-col",
        dark ? "bg-black text-white" : "bg-white text-zinc-900",
        page ? "fixed inset-0 z-50" : "relative",
      )}
    >
      {(showTitle || sections.length > 0) && header}
      {body}
      {controls}
      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Set as band key?</AlertDialogTitle>
            <AlertDialogDescription>
              Everyone will see this song shifted{" "}
              {fmt(foldSemitones(bandOffset))} semitones from the original
              {soundingKey ? `, in the key of ${soundingKey}` : ""}.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              data-testid="chords-set-band-key-confirm"
              onClick={confirmBandKey}
            >
              Set band key
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
