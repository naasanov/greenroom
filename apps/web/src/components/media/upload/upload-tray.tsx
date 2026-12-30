"use client";

import { CheckCheck, FolderInput, Music2, Plus, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { PICKER_HINT } from "../picker-wait";
import type {
  FilesUploadEntry,
  GigUploadEntry,
  UploadEntry,
} from "./upload-store";
import { BatchBar, isActive } from "./upload-progress";
import { FilesUploadTile, GigUploadTile } from "./upload-tile";

const GIG_CANCEL_ALL =
  "Unfinished uploads will be stopped and discarded. Finished files stay in the gallery.";
const FILES_CANCEL_ALL = "Unfinished uploads will be stopped and discarded.";
/** The Files tray sits above the tab bar on phones and flush to the bottom on desktop. */
const FILES_PLACEMENT =
  "bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] md:bottom-0";

interface UploadTrayBaseProps {
  selected: Set<string>;
  editingKey: string | null;
  songTitle: (id: string | null) => string | null;
  /** True when every tray entry is selected; the button then reads Deselect all. */
  allSelected: boolean;
  /** Selects every tray entry, or clears the selection when allSelected. */
  onSelectAll: () => void;
  onToggle: (key: string) => void;
  onStartRename: (key: string) => void;
  onRename: (key: string, name: string | null) => void;
  onRetry: (key: string) => void;
  onCancel: (key: string) => void;
  /** Opens the folder / song picker for every tray entry. */
  onPickFolder: () => void;
  /** Hides the folder button. */
  noFolder?: boolean;
  onPickSong: () => void;
  onCancelAll: () => void;
  onDismissDone: () => void;
  onHeight: (px: number) => void;
}

interface GigTrayProps {
  surface: "gig";
  entries: GigUploadEntry[];
  /** Entries shown in the gallery instead of the tray list. */
  hiddenKeys: Set<string>;
  /** Opens the file picker for entries that lost their file in a reload. */
  onReadd: () => void;
}

interface FilesTrayProps {
  surface: "files";
  entries: FilesUploadEntry[];
  /** Label for the folder an entry was moved to. */
  folderTitle: (e: FilesUploadEntry) => string | null;
  /** Plays the slide-in on mount; false when the tray replaces one already on screen. */
  animate: boolean;
}

export type UploadTrayProps = UploadTrayBaseProps &
  (GigTrayProps | FilesTrayProps);

/** Thin bottom tray: batch bar, Select all / Folder / Song buttons, and one tile per upload. */
export function UploadTray(props: UploadTrayProps) {
  const {
    selected,
    editingKey,
    songTitle,
    allSelected,
    onSelectAll,
    onToggle,
    onStartRename,
    onRename,
    onRetry,
    onCancel,
    onPickFolder,
    noFolder,
    onPickSong,
    onCancelAll,
    onDismissDone,
    onHeight,
  } = props;
  const entries: UploadEntry[] = props.entries;
  const gig = props.surface === "gig" ? props : null;
  const files = props.surface === "files" ? props : null;
  const [confirm, setConfirm] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const visible = entries.filter((e) => !gig?.hiddenKeys.has(e.key));
  const active = visible.filter(isActive);
  const hasReadd = visible.some((e) => e.status === "readd");
  // Entries awaiting a re-pick cannot be moved or assigned, so only Re-add applies.
  const readdOnly =
    visible.length > 0 && visible.every((e) => e.status === "readd");
  const hasDone = visible.some((e) => e.status === "done");
  const cancellable = visible.some((e) => e.status !== "done");

  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => onHeight(el.offsetHeight));
    ro.observe(el);
    onHeight(el.offsetHeight);
    return () => {
      ro.disconnect();
      onHeight(0);
    };
  }, [onHeight]);

  return (
    <div
      ref={root}
      data-testid="upload-tray"
      role="region"
      aria-label="Uploads"
      className={cn(
        "fixed inset-x-0 bottom-0 z-30 border-t bg-background shadow-lift",
        (gig || files?.animate) &&
          "animate-in duration-300 slide-in-from-bottom",
        files && FILES_PLACEMENT,
      )}
    >
      <BatchBar entries={entries} className="absolute inset-x-0 top-0" />
      <div className="flex flex-wrap items-center gap-2 px-3 pt-2.5 pb-1">
        {readdOnly ? (
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">
            Pick the same files again to finish these uploads.
          </p>
        ) : (
          <>
            <Button
              variant="outline"
              size="sm"
              data-testid="upload-select-all"
              onClick={onSelectAll}
              className="rounded-full"
            >
              <CheckCheck /> {allSelected ? "Deselect all" : "Select all"}
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-testid="upload-folder"
              onClick={onPickFolder}
              hidden={noFolder}
              className="rounded-full"
            >
              <FolderInput /> Folder
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-testid="upload-song-pick"
              onClick={onPickSong}
              className="rounded-full"
            >
              <Music2 /> Song
            </Button>
          </>
        )}
        <div className="ml-auto flex items-center gap-1">
          {gig && hasReadd ? (
            <Button
              variant="secondary"
              size="sm"
              data-testid="upload-readd-pick"
              onClick={gig.onReadd}
            >
              <Plus /> Re-add
            </Button>
          ) : null}
          {active.length === 0 && hasDone ? (
            <Button
              variant="ghost"
              size="sm"
              data-testid="upload-dismiss"
              onClick={onDismissDone}
            >
              Dismiss
            </Button>
          ) : null}
          {cancellable ? (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label="Cancel all uploads"
              data-testid="upload-cancel-all"
              onClick={() => setConfirm(true)}
            >
              <X />
            </Button>
          ) : null}
        </div>
      </div>
      {hasReadd ? (
        <p
          data-testid="upload-readd-hint"
          className="px-3 text-xs text-muted-foreground"
        >
          {PICKER_HINT}
        </p>
      ) : null}
      {active.length > 0 ? (
        <p
          data-testid="upload-keep-open"
          className="px-3 text-xs text-muted-foreground"
        >
          Keep this page open until uploads finish
        </p>
      ) : null}
      <ul
        data-testid="upload-list"
        className="flex gap-3 overflow-x-auto px-4 pt-2.5 pb-[max(0.25rem,env(safe-area-inset-bottom))]"
      >
        {visible.map((e) => {
          const tile = {
            selected: selected.has(e.key),
            editing: editingKey === e.key,
            songTitle: songTitle(e.songId),
            onToggle: () => onToggle(e.key),
            onStartRename: () => onStartRename(e.key),
            onRename: (name: string | null) => onRename(e.key, name),
            onRetry: () => onRetry(e.key),
            onCancel: () => onCancel(e.key),
          };
          return e.kind === "files" ? (
            <FilesUploadTile
              key={e.key}
              entry={e}
              folderTitle={files?.folderTitle(e) ?? null}
              {...tile}
            />
          ) : (
            <GigUploadTile key={e.key} entry={e} {...tile} />
          );
        })}
      </ul>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Cancel all uploads?"
        description={files ? FILES_CANCEL_ALL : GIG_CANCEL_ALL}
        confirmLabel="Cancel uploads"
        destructive
        onConfirm={() => {
          setConfirm(false);
          onCancelAll();
        }}
      />
    </div>
  );
}
