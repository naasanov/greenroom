"use client";

import { useSyncExternalStore } from "react";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { cn } from "@/lib/utils";

const subscribeNoop = () => () => {};

const btnClass =
  "inline-flex size-9 shrink-0 items-center justify-center gap-0.5 rounded-lg bg-white/10 text-xs font-medium text-white outline-none transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-50";

function Key({
  label,
  title,
  mod,
  dir,
  disabled,
  hideOnPhone,
  onClick,
}: {
  label: string;
  title: string;
  mod?: string;
  dir: "left" | "right";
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
      {mod ? <span aria-hidden>{mod}</span> : null}
      <Arrow className="size-4" aria-hidden />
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
        hideOnPhone
        disabled={disabled}
        onClick={() => onJumpMarker(-1)}
      />
      <Key
        label="Back 5 seconds"
        title="Back 5 seconds (←)"
        dir="left"
        disabled={disabled}
        onClick={() => onSeekBy(-5000)}
      />
      <Key
        label="Back 1 second"
        title="Back 1 second (Shift+←)"
        mod="⇧"
        dir="left"
        disabled={disabled}
        onClick={() => onSeekBy(-1000)}
      />
      <Key
        label="Forward 1 second"
        title="Forward 1 second (Shift+→)"
        mod="⇧"
        dir="right"
        disabled={disabled}
        onClick={() => onSeekBy(1000)}
      />
      <Key
        label="Forward 5 seconds"
        title="Forward 5 seconds (→)"
        dir="right"
        disabled={disabled}
        onClick={() => onSeekBy(5000)}
      />
      <Key
        label="Next marker"
        title={`Next marker (${ctrlName}+→)`}
        mod={cmd}
        dir="right"
        hideOnPhone
        disabled={disabled}
        onClick={() => onJumpMarker(1)}
      />
    </div>
  );
}
