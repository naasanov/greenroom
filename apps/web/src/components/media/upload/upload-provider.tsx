"use client";

import { useQueryClient } from "@tanstack/react-query";
import {
  createContext,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  UploadStore,
  type FilesUploadEntry,
  type GigUploadEntry,
  type UploadEntry,
} from "./upload-store";
import { useWakeLock } from "./use-wake-lock";

const UploadContext = createContext<UploadStore | null>(null);

/** Mounts the upload queue above the routes so uploads survive leaving the gallery. */
export function UploadProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const [store] = useState(() => new UploadStore(qc));
  const entries = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );
  useWakeLock(
    entries.some((e) => e.status === "queued" || e.status === "uploading"),
  );
  const hasFilesEntries = entries.some((e) => e.kind === "files");
  // Runs after the routes render, so a tray mounting for the first time still reads false.
  useEffect(() => {
    store.setFilesTrayShown(hasFilesEntries);
  }, [store, hasFilesEntries]);
  return (
    <UploadContext.Provider value={store}>{children}</UploadContext.Provider>
  );
}

const EMPTY: UploadEntry[] = [];

const isFilesEntry = (e: UploadEntry): e is FilesUploadEntry =>
  e.kind === "files";

/** The shared store plus this gig's entries (re-rendered on every change). */
export function useGigUploads(gigId: string) {
  const store = useContext(UploadContext);
  if (!store) throw new Error("UploadProvider is missing");
  const all = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => EMPTY,
  );
  const entries = all.filter(
    (e): e is GigUploadEntry => e.kind === "gig" && e.gigId === gigId,
  );
  return { store, entries };
}

/** The shared store plus the Files-tab entries. */
export function useFilesUploads() {
  const store = useContext(UploadContext);
  if (!store) throw new Error("UploadProvider is missing");
  const all = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    () => EMPTY,
  );
  return { store, entries: all.filter(isFilesEntry) };
}

export function useUploadStore(): UploadStore {
  const store = useContext(UploadContext);
  if (!store) throw new Error("UploadProvider is missing");
  return store;
}
