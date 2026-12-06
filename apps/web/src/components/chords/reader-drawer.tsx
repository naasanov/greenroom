"use client";

import type { ReactNode } from "react";
import { Minus, Plus, X } from "lucide-react";
import { cn } from "cn";
import type { ChordsTheme } from "./chord-sheet-view";

const btnBg = (theme: ChordsTheme) =>
  theme === "dark"
    ? "bg-white/10 hover:bg-white/20"
    : "bg-zinc-900/10 hover:bg-zinc-900/20";

/** Setting panel above the reader toolbar: full width in flow on phones, a floating bottom-right panel on md+. */
export function ReaderDrawer({
  title,
  theme,
  testId,
  onClose,
  children,
}: {
  title: string;
  theme: ChordsTheme;
  testId: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const dark = theme === "dark";
  return (
    <div
      role="dialog"
      aria-label={title}
      data-testid={testId}
      onKeyDown={(e) => {
        if (e.key === "Escape") onClose();
      }}
      className={cn(
        "flex max-h-[33vh] flex-col gap-3 overflow-y-auto border-t px-4 pt-3 pb-4 animate-in slide-in-from-bottom duration-200 md:absolute md:right-4 md:bottom-full md:z-0 md:w-96 md:max-w-[calc(100%-2rem)] md:rounded-t-2xl md:border-x md:shadow-2xl",
        dark
          ? "bg-zinc-950 border-white/15 text-white"
          : "bg-zinc-100 border-zinc-300 text-zinc-900",
      )}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-semibold">{title}</h2>
        <button
          type="button"
          aria-label={`Close ${title.toLowerCase()}`}
          onClick={onClose}
          className={cn(
            "inline-flex size-11 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sky-400",
            dark ? "hover:bg-white/10" : "hover:bg-zinc-900/10",
          )}
        >
          <X className="size-5" />
        </button>
      </div>
      {children}
    </div>
  );
}

export function ReaderStepper({
  theme,
  readout,
  sub,
  decLabel,
  incLabel,
  decTestId,
  incTestId,
  readoutTestId,
  decDisabled,
  incDisabled,
  onDec,
  onInc,
  resetLabel,
  resetTestId,
  onReset,
  resetDisabled,
}: {
  theme: ChordsTheme;
  readout: string;
  sub?: string;
  decLabel: string;
  incLabel: string;
  decTestId: string;
  incTestId: string;
  readoutTestId: string;
  decDisabled?: boolean;
  incDisabled?: boolean;
  onDec: () => void;
  onInc: () => void;
  resetLabel: string;
  resetTestId: string;
  onReset: () => void;
  resetDisabled?: boolean;
}) {
  const step = cn(
    "inline-flex size-11 shrink-0 items-center justify-center rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-40",
    btnBg(theme),
  );
  return (
    <>
      <div className="flex items-center gap-3">
        <button
          type="button"
          aria-label={decLabel}
          data-testid={decTestId}
          disabled={decDisabled}
          onClick={onDec}
          className={step}
        >
          <Minus className="size-5" />
        </button>
        <div className="flex-1 text-center">
          <div
            aria-live="polite"
            data-testid={readoutTestId}
            className="text-3xl font-semibold tabular-nums"
          >
            {readout}
          </div>
          {sub && <div className="text-xs opacity-60">{sub}</div>}
        </div>
        <button
          type="button"
          aria-label={incLabel}
          data-testid={incTestId}
          disabled={incDisabled}
          onClick={onInc}
          className={step}
        >
          <Plus className="size-5" />
        </button>
      </div>
      <button
        type="button"
        aria-label={resetLabel}
        data-testid={resetTestId}
        disabled={resetDisabled}
        onClick={onReset}
        className={cn(
          "min-h-11 w-full rounded-lg text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-sky-400 disabled:opacity-40",
          btnBg(theme),
        )}
      >
        Reset
      </button>
    </>
  );
}
