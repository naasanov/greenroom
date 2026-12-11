"use client";

import { useCallback, useState } from "react";

export const MIN_RATE = 0.5;
export const MAX_RATE = 2;
export const MIN_SEMITONES = -6;
export const MAX_SEMITONES = 6;
export const MIN_VOLUME = 0;
export const MAX_VOLUME = 1;

interface Settings {
  rate: number;
  semitones: number;
  volume: number;
  loopOpen: boolean;
  loopStartId: string;
  loopEndId: string;
}

const DEFAULTS: Settings = {
  rate: 1,
  semitones: 0,
  volume: 1,
  loopOpen: false,
  loopStartId: "",
  loopEndId: "",
};

const str = (v: unknown): string => (typeof v === "string" ? v : "");

function clampRate(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.min(MAX_RATE, Math.max(MIN_RATE, v))
    : DEFAULTS.rate;
}

function clampSemitones(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.min(MAX_SEMITONES, Math.max(MIN_SEMITONES, Math.round(v)))
    : DEFAULTS.semitones;
}

function clampVolume(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v)
    ? Math.min(MAX_VOLUME, Math.max(MIN_VOLUME, v))
    : DEFAULTS.volume;
}

function keyFor(bandId: string, fileId: string): string {
  return `greenroom:audio-settings:${bandId}:${fileId}`;
}

function read(key: string): Settings {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return DEFAULTS;
    const parsed = JSON.parse(raw) as Partial<Settings> | null;
    return {
      rate: clampRate(parsed?.rate),
      semitones: clampSemitones(parsed?.semitones),
      volume: clampVolume(parsed?.volume),
      loopOpen: parsed?.loopOpen === true,
      loopStartId: str(parsed?.loopStartId),
      loopEndId: str(parsed?.loopEndId),
    };
  } catch {
    return DEFAULTS;
  }
}

function write(key: string, settings: Settings) {
  try {
    localStorage.setItem(key, JSON.stringify(settings));
  } catch {
    // Storage can be blocked; settings then last for this page load only.
  }
}

/** Per recording, per browser speed, transpose and A-B loop, persisted in localStorage. */
export function usePlaybackSettings(bandId: string, fileId: string) {
  const key = keyFor(bandId, fileId);
  const [state, setState] = useState<{ key: string; settings: Settings }>(
    () => ({ key, settings: read(key) }),
  );

  // A different recording re-reads its own settings, so none leak between files.
  const settings = state.key === key ? state.settings : read(key);

  const update = useCallback(
    (patch: Partial<Settings>) => {
      const next = { ...read(key), ...patch };
      write(key, next);
      setState({ key, settings: next });
    },
    [key],
  );

  const setRate = useCallback(
    (r: number) => update({ rate: clampRate(r) }),
    [update],
  );
  const setSemitones = useCallback(
    (n: number) => update({ semitones: clampSemitones(n) }),
    [update],
  );

  const setVolume = useCallback(
    (v: number) => update({ volume: clampVolume(v) }),
    [update],
  );

  const setLoop = useCallback(
    (loop: { open: boolean; startId: string; endId: string }) =>
      update({
        loopOpen: loop.open,
        loopStartId: loop.startId,
        loopEndId: loop.endId,
      }),
    [update],
  );

  const setLoopOpen = useCallback(
    (open: boolean) => update({ loopOpen: open }),
    [update],
  );

  return {
    rate: settings.rate,
    semitones: settings.semitones,
    volume: settings.volume,
    loopOpen: settings.loopOpen,
    loopStartId: settings.loopStartId,
    loopEndId: settings.loopEndId,
    setRate,
    setSemitones,
    setVolume,
    setLoop,
    setLoopOpen,
  };
}
