"use client";

import { useSyncExternalStore } from "react";

const STORAGE_KEY = "greenroom.staging.seenLiveKey";
const listeners = new Set<() => void>();

function read(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

function subscribe(cb: () => void) {
  listeners.add(cb);
  window.addEventListener("storage", cb);
  return () => {
    listeners.delete(cb);
    window.removeEventListener("storage", cb);
  };
}

/** Records the live set the user has looked at. */
export function markLiveKeySeen(liveKey: string) {
  if (read() === liveKey) return;
  try {
    localStorage.setItem(STORAGE_KEY, liveKey);
  } catch {
    // Storage unavailable: the dot simply reappears next visit.
  }
  listeners.forEach((cb) => cb());
}

/** Last seen liveKey from localStorage; null when nothing is stored. */
export function useSeenLiveKey(): string | null {
  return useSyncExternalStore(subscribe, read, () => null);
}
