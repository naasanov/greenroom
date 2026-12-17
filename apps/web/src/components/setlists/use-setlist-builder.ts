"use client";

import { useIsMutating, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  CopySetlist,
  GigHistoryEntry,
  SetlistDetail,
  SetlistLink,
  SongSort,
  SongSummary,
} from "@greenroom/shared";
import {
  setlistKeys,
  useCopySetlist,
  useSetlist,
  useSetlistEditor,
  type EditTarget,
  type SetlistEditor,
  type SetlistSong,
} from "@/lib/queries/setlists";
import { loadSort } from "@/components/library/song-utils";
import { isApiError } from "@/lib/api";
import { useLinkedSong, useSongPool } from "@/lib/queries/songs";
import { useFileParam } from "@/lib/use-file-param";
import { useMediaQuery } from "@/lib/use-media-query";

/** RightSheet's slide-out time; the sheet unmounts after it. */
const SHEET_EXIT_MS = 400;

/**
 * Runs before every edit. Resolve `false` to cancel the edit; resolve a
 * setlist id to apply it to that setlist instead (a practice drawer can fork
 * the occurrence's setlist here). Resolve anything else to continue.
 */
export type BeforeChange = () =>
  boolean | string | void | Promise<boolean | string | void>;

/** Where the library drawer sits: beside the event drawer, over it, or stacked (phone). */
export type LibraryMode = "side" | "overlay" | "stack";

export interface SetlistBuilder {
  bandId: string;
  setlistId: string | undefined;
  /** False only while a setlist is expected but has no id yet (gigs load theirs first). */
  ready: boolean;
  setlist: SetlistDetail | undefined;
  loadError: boolean;
  editor: SetlistEditor;
  songs: SongSummary[] | undefined;
  /** Library picker order, shared with the Music Library tab. */
  sort: SongSort;
  setSort: (sort: SongSort) => void;
  /**
   * Runs an edit: asks first when the setlist is linked, then goes through
   * `beforeChange`. `apply` gets where to send it. `link` marks a re-link.
   */
  guarded: (
    apply: (to: EditTarget) => unknown,
    opts?: { link?: boolean; copy?: boolean },
  ) => Promise<void>;
  /** The link an edit is about to break, while the question is open. */
  unlinkFrom: SetlistLink | null;
  answerUnlink: (unlink: boolean) => void;
  /** Grows with every cancelled edit, so views drop their local preview of it. */
  revision: number;
  /** True while edits must wait (copy or link saving, link state unknown). */
  busy: boolean;
  /** This setlist may follow a gig's (practices only). */
  linkable: boolean;
  libraryOpen: boolean;
  setLibraryOpen: (open: boolean) => void;
  historyOpen: boolean;
  setHistoryOpen: (open: boolean) => void;
  /** The add-song sheet; `open` turns false while it slides away. */
  sheet: {
    nonce: number;
    initialText: string;
    open: boolean;
    /** Set when the sheet shows an existing song instead of the add flow. */
    songId?: string;
    /** The URL named the song and it is not yet known to exist. */
    fromLink?: boolean;
  } | null;
  openSheet: (initialText?: string) => void;
  /** Opens the song sheet on an existing song. */
  viewSong: (songId: string) => void;
  closeSheet: () => void;
  copyEntry: GigHistoryEntry | null;
  requestCopy: (entry: GigHistoryEntry) => void;
  cancelCopy: () => void;
  copy: (entry: GigHistoryEntry, mode: CopySetlist["mode"]) => void;
  copyFailed: boolean;
  mode: LibraryMode;
  /** True when the event drawer must make room for the add-song sheet. */
  besideEffective: boolean;
  /** Setlist id to leave out of the copy picker (the current gig's own). */
  excludeGigId: string | undefined;
}

/**
 * State and edit actions for one setlist, shared by the section in the event
 * drawer and the library/copy/add-song drawers beside it. `beside` is true
 * when the event drawer already sits left of the agenda sheet.
 */
export function useSetlistBuilder({
  bandId,
  setlistId,
  beside = false,
  excludeGigId,
  beforeChange,
  allowEmpty = false,
  linkable = false,
}: {
  bandId: string;
  setlistId: string | undefined;
  beside?: boolean;
  excludeGigId?: string;
  beforeChange?: BeforeChange;
  /** Treat a missing setlist id as "no setlist yet"; `beforeChange` supplies one on the first edit. */
  allowEmpty?: boolean;
  linkable?: boolean;
}): SetlistBuilder {
  const detail = useSetlist(bandId, setlistId);
  const editor = useSetlistEditor(bandId, setlistId);
  const [sort, setSort] = useState<SongSort>("recent");
  const [sortReady, setSortReady] = useState(false);
  if (!sortReady && typeof window !== "undefined") {
    setSortReady(true);
    setSort(loadSort());
  }
  const songsQuery = useSongPool(bandId, sort, sortReady);
  const copyMutation = useCopySetlist(bandId, setlistId);
  const [libraryOpen, setLibraryOpenState] = useState(false);
  const [historyOpen, setHistoryOpenState] = useState(false);
  const [sheet, setSheet] = useState<SetlistBuilder["sheet"]>(null);
  const [copyEntry, setCopyEntry] = useState<GigHistoryEntry | null>(null);
  const nonce = useRef(0);
  // A file link from a song sheet names the song, so the drawer reopens that sheet.
  const linkedSong = useSearchParams().get("song");
  const [seenSong, setSeenSong] = useState<string | null>(null);
  if (linkedSong !== seenSong) {
    setSeenSong(linkedSong);
    if (linkedSong && !(sheet?.open && sheet.songId === linkedSong)) {
      setSheet({
        nonce: 0,
        initialText: "",
        open: true,
        songId: linkedSong,
        fromLink: true,
      });
    }
  }
  // A linked sheet waits for its song's first answer, so a dead link never shows one.
  const linkId = (sheet?.fromLink && sheet.songId) || null;
  const linked = useLinkedSong(bandId, linkId);
  const [deadLinks, setDeadLinks] = useState(0);
  if (linkId && !linked.data && isApiError(linked.error, 404)) {
    setSheet(null);
    setDeadLinks((n) => n + 1);
  } else if (
    linkId &&
    (linked.data || linked.failureCount > 0 || !linked.isLoading)
  ) {
    setSheet((s) => s && { ...s, fromLink: false });
  }
  const shownSheet = sheet?.fromLink ? null : sheet;
  const { close: dropLink } = useFileParam();
  useEffect(() => {
    if (deadLinks) dropLink();
  }, [deadLinks, dropLink]);

  const wide = useMediaQuery("(min-width: 768px)");
  const sheetOpen = !!shownSheet?.open;
  const besideEffective = beside || (wide && sheetOpen);
  const fitsBesideAgenda = useMediaQuery("(min-width: 1280px)");
  const fitsAlone = useMediaQuery("(min-width: 960px)");
  const fits = besideEffective ? fitsBesideAgenda : fitsAlone;
  const mode: LibraryMode = !wide ? "stack" : fits ? "side" : "overlay";

  const qc = useQueryClient();
  const beforeChangeRef = useRef(beforeChange);
  const setlistIdRef = useRef(setlistId);
  useEffect(() => {
    beforeChangeRef.current = beforeChange;
    setlistIdRef.current = setlistId;
  });
  const [unlinkFrom, setUnlinkFrom] = useState<SetlistLink | null>(null);
  const asking = useRef<((unlink: boolean) => void) | null>(null);
  // True from the unlink question until its edit is applied.
  const unlinking = useRef(false);
  const copyFlight = useRef(false);
  const [copying, setCopying] = useState(false);
  const copyPending =
    useIsMutating({ mutationKey: setlistKeys.copy(bandId) }) > 0;
  const [revision, setRevision] = useState(0);

  const answerUnlink = useCallback((unlink: boolean) => {
    const resolve = asking.current;
    asking.current = null;
    setUnlinkFrom(null);
    resolve?.(unlink);
  }, []);

  const guarded = useCallback<SetlistBuilder["guarded"]>(
    async (apply, opts) => {
      const cancel = () => setRevision((n) => n + 1);
      if (unlinking.current || (copyFlight.current && !opts?.copy)) {
        return cancel();
      }
      // Read from the cache, which an unlinking edit updates at once.
      const id = setlistIdRef.current;
      const link =
        id && !opts?.link
          ? qc.getQueryData<SetlistDetail>(setlistKeys.detail(bandId, id))
              ?.linkedTo
          : null;
      if (link) {
        unlinking.current = true;
        const confirmed = await new Promise<boolean>((resolve) => {
          asking.current = resolve;
          setUnlinkFrom(link);
        });
        if (!confirmed) {
          unlinking.current = false;
          return cancel();
        }
      }
      let done: unknown;
      try {
        const unlink = link ? true : undefined;
        const guard = beforeChangeRef.current;
        // Without a guard the edit applies in the same tick as the tap or drop.
        if (!guard) done = apply({ unlink });
        else {
          const result = await guard();
          if (result === false) return cancel();
          const target = typeof result === "string" ? result : undefined;
          done = apply({ target, unlink });
        }
      } finally {
        if (link) unlinking.current = false;
      }
      await done;
    },
    [qc, bandId],
  );

  const setLibraryOpen = useCallback((open: boolean) => {
    setLibraryOpenState(open);
    if (open) setHistoryOpenState(false);
  }, []);
  const setHistoryOpen = useCallback((open: boolean) => {
    setHistoryOpenState(open);
    if (open) setLibraryOpenState(false);
  }, []);

  const openSheet = useCallback((initialText = "") => {
    nonce.current += 1;
    setSheet({ nonce: nonce.current, initialText, open: true });
  }, []);
  const viewSong = useCallback((songId: string) => {
    nonce.current += 1;
    setSheet({ nonce: nonce.current, initialText: "", open: true, songId });
  }, []);
  // The sheet stays mounted while it slides away, then is dropped.
  const closeSheet = useCallback(() => {
    setSheet((s) => (s ? { ...s, open: false } : s));
    setTimeout(() => setSheet((s) => (s && !s.open ? null : s)), SHEET_EXIT_MS);
  }, []);

  const { mutateAsync: copyAsync } = copyMutation;
  const copy = useCallback(
    (entry: GigHistoryEntry, mode: CopySetlist["mode"]) => {
      setCopyEntry(null);
      if (copyFlight.current) return;
      copyFlight.current = true;
      setCopying(true);
      void guarded(
        ({ target, unlink }) =>
          copyAsync({
            sourceSetlistId: entry.setlistId,
            mode,
            target,
            unlink,
          }).catch(() => {}), // surfaced through `copyFailed`
        { copy: true, link: mode === "link" },
      ).finally(() => {
        copyFlight.current = false;
        setCopying(false);
      });
    },
    [guarded, copyAsync],
  );

  const requestCopy = useCallback(
    (entry: GigHistoryEntry) => {
      setHistoryOpenState(false);
      // A linkable setlist always asks, since copy and link differ even when empty.
      if (!linkable && (detail.data?.songCount ?? 0) === 0) {
        copy(entry, "replace");
      } else setCopyEntry(entry);
    },
    [linkable, detail.data?.songCount, copy],
  );

  return {
    bandId,
    setlistId,
    ready: !!setlistId || allowEmpty,
    setlist: detail.data,
    loadError: detail.isError,
    editor,
    songs: songsQuery.data,
    sort,
    setSort,
    guarded,
    unlinkFrom,
    answerUnlink,
    revision,
    // An unloaded practice setlist may be linked, so it takes no edits yet.
    busy: copying || copyPending || (linkable && !!setlistId && !detail.data),
    linkable,
    libraryOpen,
    setLibraryOpen,
    historyOpen,
    setHistoryOpen,
    sheet: shownSheet,
    openSheet,
    viewSong,
    closeSheet,
    copyEntry,
    requestCopy,
    cancelCopy: () => setCopyEntry(null),
    copy,
    copyFailed: copyMutation.isError,
    mode,
    besideEffective,
    excludeGigId,
  };
}

export type { SetlistSong };
