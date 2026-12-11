"use client";

import { Gauge, Minus, Music, Plus, Volume2, VolumeX } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  MAX_SEMITONES,
  MIN_SEMITONES,
} from "@/components/audio-player/use-playback-settings";
import { PlayerSheet } from "./player-sheet";

export type SettingPanel = "speed" | "pitch" | "volume";

const RATES = [
  0.5, 0.6, 0.7, 0.75, 0.8, 0.85, 0.9, 0.95, 1, 1.1, 1.25, 1.5, 1.75, 2,
];

function nearestIndex(rate: number): number {
  let best = 0;
  for (let i = 1; i < RATES.length; i++) {
    if (Math.abs(RATES[i]! - rate) < Math.abs(RATES[best]! - rate)) best = i;
  }
  return best;
}

const stepClass =
  "inline-flex size-11 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white outline-none transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 disabled:pointer-events-none disabled:opacity-50";
const resetClass =
  "inline-flex min-h-11 w-full items-center justify-center rounded-lg bg-white/10 px-3 text-sm font-medium text-white outline-none transition-colors hover:bg-white/20 focus-visible:ring-2 focus-visible:ring-white/60 disabled:opacity-50";

const signed = (n: number) => `${n > 0 ? "+" : ""}${n}`;

function TriggerButton({
  testId,
  icon,
  name,
  value,
  open,
  muted,
  onClick,
}: {
  testId: string;
  icon: React.ReactNode;
  name: string;
  value: string;
  open: boolean;
  muted: boolean;
  onClick(): void;
}) {
  return (
    <Button
      type="button"
      variant="secondary"
      data-testid={testId}
      aria-expanded={open}
      onClick={onClick}
      className="h-11"
    >
      {icon}
      {name}{" "}
      <span className={cn("tabular-nums", muted && "opacity-70")}>{value}</span>
    </Button>
  );
}

/** Speed and Pitch trigger buttons, styled like their sibling Add marker button. */
export function SpeedPitchButtons(props: {
  open: SettingPanel | null;
  onOpenChange(next: SettingPanel | null): void;
  rate: number;
  semitones: number;
  volume: number;
}) {
  const { open, onOpenChange } = props;
  const toggle = (p: SettingPanel) => onOpenChange(open === p ? null : p);
  return (
    <>
      <TriggerButton
        testId="speed-button"
        icon={<Gauge />}
        name="Speed"
        value={`${props.rate}x`}
        open={open === "speed"}
        muted={props.rate === 1}
        onClick={() => toggle("speed")}
      />
      <TriggerButton
        testId="pitch-button"
        icon={<Music />}
        name="Pitch"
        value={signed(props.semitones)}
        open={open === "pitch"}
        muted={props.semitones === 0}
        onClick={() => toggle("pitch")}
      />
      <TriggerButton
        testId="volume-button"
        icon={props.volume === 0 ? <VolumeX /> : <Volume2 />}
        name="Volume"
        value={`${Math.round(props.volume * 100)}%`}
        open={open === "volume"}
        muted={props.volume === 1}
        onClick={() => toggle("volume")}
      />
    </>
  );
}

function Stepper(props: {
  readoutId: string;
  readout: string;
  decLabel: string;
  incLabel: string;
  resetLabel: string;
  decDisabled: boolean;
  incDisabled: boolean;
  onDec(): void;
  onInc(): void;
  onReset(): void;
}) {
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          aria-label={props.decLabel}
          disabled={props.decDisabled}
          onClick={props.onDec}
          className={stepClass}
        >
          <Minus className="size-4" />
        </button>
        <p
          data-testid={props.readoutId}
          aria-live="polite"
          className="min-w-0 flex-1 text-center text-3xl font-semibold tabular-nums"
        >
          {props.readout}
        </p>
        <button
          type="button"
          aria-label={props.incLabel}
          disabled={props.incDisabled}
          onClick={props.onInc}
          className={stepClass}
        >
          <Plus className="size-4" />
        </button>
      </div>
      <button
        type="button"
        aria-label={props.resetLabel}
        onClick={props.onReset}
        className={resetClass}
      >
        Reset
      </button>
    </>
  );
}

/** Bottom drawer for the open setting panel, or nothing when none is open. */
export function SpeedPitchSheet(props: {
  open: SettingPanel | null;
  onClose(): void;
  rate: number;
  semitones: number;
  onRateChange(r: number): void;
  onSemitonesChange(n: number): void;
  volume: number;
  onVolumeChange(v: number): void;
}) {
  const idx = nearestIndex(props.rate);
  const st = props.semitones;

  if (props.open === "speed") {
    return (
      <PlayerSheet
        title="Speed"
        closeLabel="Close speed"
        testId="speed-panel"
        onClose={props.onClose}
      >
        <Stepper
          readoutId="speed-readout"
          readout={`${props.rate}x`}
          decLabel="Slower"
          incLabel="Faster"
          resetLabel="Reset speed"
          decDisabled={idx === 0 && props.rate <= RATES[0]!}
          incDisabled={idx === RATES.length - 1 && props.rate >= RATES[idx]!}
          onDec={() => {
            const target =
              props.rate > RATES[idx]! ? idx : Math.max(0, idx - 1);
            props.onRateChange(RATES[target]!);
          }}
          onInc={() => {
            const target =
              props.rate < RATES[idx]!
                ? idx
                : Math.min(RATES.length - 1, idx + 1);
            props.onRateChange(RATES[target]!);
          }}
          onReset={() => props.onRateChange(1)}
        />
      </PlayerSheet>
    );
  }
  if (props.open === "pitch") {
    return (
      <PlayerSheet
        title="Transpose"
        closeLabel="Close transpose"
        testId="pitch-panel"
        onClose={props.onClose}
      >
        <Stepper
          readoutId="transpose-readout"
          readout={`${signed(st)} st`}
          decLabel="Transpose down"
          incLabel="Transpose up"
          resetLabel="Reset transpose"
          decDisabled={st <= MIN_SEMITONES}
          incDisabled={st >= MAX_SEMITONES}
          onDec={() => props.onSemitonesChange(Math.max(MIN_SEMITONES, st - 1))}
          onInc={() => props.onSemitonesChange(Math.min(MAX_SEMITONES, st + 1))}
          onReset={() => props.onSemitonesChange(0)}
        />
      </PlayerSheet>
    );
  }
  if (props.open === "volume") {
    const pct = Math.round(props.volume * 100);
    const setPct = (n: number) =>
      props.onVolumeChange(Math.min(100, Math.max(0, n)) / 100);
    return (
      <PlayerSheet
        title="Volume"
        closeLabel="Close volume"
        testId="volume-sheet"
        onClose={props.onClose}
      >
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            aria-label="Volume down"
            disabled={pct <= 0}
            onClick={() => setPct(pct - 10)}
            className={stepClass}
          >
            <Minus className="size-4" />
          </button>
          <input
            type="range"
            aria-label="Volume"
            min={0}
            max={100}
            step={1}
            value={pct}
            onChange={(e) => setPct(Number(e.target.value))}
            className="volume-slider h-11 w-full min-w-0 flex-1 cursor-pointer appearance-none bg-transparent"
          />
          <button
            type="button"
            aria-label="Volume up"
            disabled={pct >= 100}
            onClick={() => setPct(pct + 10)}
            className={stepClass}
          >
            <Plus className="size-4" />
          </button>
        </div>
        <p
          data-testid="volume-readout"
          aria-live="polite"
          className="text-center text-3xl font-semibold tabular-nums"
        >
          {pct}%
        </p>
        <button
          type="button"
          aria-label="Reset volume"
          disabled={pct === 100}
          onClick={() => props.onVolumeChange(1)}
          className={resetClass}
        >
          Reset
        </button>
      </PlayerSheet>
    );
  }
  return null;
}
