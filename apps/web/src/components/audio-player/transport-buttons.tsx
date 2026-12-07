"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { ArrowLeft, ArrowRight, SkipBack, SkipForward } from "lucide-react";
import { cn } from "@/lib/utils";

const subscribeNoop = () => () => {};

const btnClass =
  "inline-flex h-9 min-w-9 px-1 shrink-0 items-center justify-center gap-0.5 rounded-lg bg-white/10 text-xs font-medium text-white outline-none transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-50";

function Key({
  label,
  title,
  mod,
  dir,
  touch,
  disabled,
  hideOnPhone,
  onClick,
}: {
  label: string;
  title: string;
  mod?: string;
  dir: "left" | "right";
  touch: ReactNode;
  disabled: boolean;
  hideOnPhone?: boolean;
  onClick(): void;
}) {
  const Arrow = dir === "left" ? ArrowLeft : ArrowRight;
  return (
    <button
      type="button"
      aria-label={label}
      title={title}
      disabled={disabled}
      onClick={onClick}
      className={cn(btnClass, hideOnPhone && "hidden sm:inline-flex")}
    >
      <span
        aria-hidden
        className="inline-flex items-center gap-0.5 pointer-coarse:hidden"
      >
        {mod ? <span>{mod}</span> : null}
        <Arrow className="size-4" />
      </span>
      <span
        aria-hidden
        className="hidden items-center gap-0.5 tabular-nums pointer-coarse:inline-flex"
      >
        {touch}
      </span>
    </button>
  );
}

/** Seek and marker-jump buttons that mirror the arrow-key shortcuts. */
export function TransportButtons({
  disabled,
  onSeekBy,
  onJumpMarker,
}: {
  disabled: boolean;
  onSeekBy(deltaMs: number): void;
  onJumpMarker(dir: 1 | -1): void;
}) {
  const cmd = useSyncExternalStore(
    subscribeNoop,
    () =>
      /mac|iphone|ipad/i.test(navigator.platform || navigator.userAgent)
        ? "⌘"
        : "Ctrl",
    () => "⌘",
  );
  const ctrlName = cmd === "Ctrl" ? "Ctrl" : "Cmd";

  return (
    <div className="ml-auto flex shrink-0 items-center gap-1">
      <Key
        label="Previous marker"
        title={`Previous marker (${ctrlName}+←)`}
        mod={cmd}
        dir="left"
        touch={<SkipBack className="size-4" />}
        hideOnPhone
        disabled={disabled}
        onClick={() => onJumpMarker(-1)}
      />
      <Key
        label="Back 5 seconds"
        title="Back 5 seconds (←)"
        dir="left"
        touch={
          <>
            <ArrowLeft className="size-4" />
            5s
          </>
        }
        disabled={disabled}
        onClick={() => onSeekBy(-5000)}
      />
      <Key
        label="Back 1 second"
        title="Back 1 second (Shift+←)"
        mod="⇧"
        dir="left"
        touch={
          <>
            <ArrowLeft className="size-4" />
            1s
          </>
        }
        disabled={disabled}
        onClick={() => onSeekBy(-1000)}
      />
      <Key
        label="Forward 1 second"
        title="Forward 1 second (Shift+→)"
        mod="⇧"
        dir="right"
        touch={
          <>
            1s
            <ArrowRight className="size-4" />
          </>
        }
        disabled={disabled}
        onClick={() => onSeekBy(1000)}
      />
      <Key
        label="Forward 5 seconds"
        title="Forward 5 seconds (→)"
        dir="right"
        touch={
          <>
            5s
            <ArrowRight className="size-4" />
          </>
        }
        disabled={disabled}
        onClick={() => onSeekBy(5000)}
      />
      <Key
        label="Next marker"
        title={`Next marker (${ctrlName}+→)`}
        mod={cmd}
        dir="right"
        touch={<SkipForward className="size-4" />}
        hideOnPhone
        disabled={disabled}
        onClick={() => onJumpMarker(1)}
      />
    </div>
  );
}
