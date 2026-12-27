"use client";

import { FolderInput } from "lucide-react";
import { useMemo, useState } from "react";
import { BottomDrawer } from "@/components/app/bottom-drawer";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
import { toggleAll } from "@/components/media/media-selection";
import type {
  UploadEntry,
  UploadStore,
} from "@/components/media/upload/upload-store";
import { UploadTray } from "@/components/media/upload/upload-tray";
import { SongPickerDrawer } from "@/components/setlists/setlist-aside";
import { Button } from "@/components/ui/button";

export interface FolderChoice {
  id: string;
  name: string;
}

/** Upload tray for the Files tab: per-file rename and cancel, plus folder and song choice. */
export function FilesUploadTray({
  bandId,
  store,
  entries,
  folderId,
  subfolders,
  onHeight,
}: {
  bandId: string;
  store: UploadStore;
  entries: UploadEntry[];
  /** The folder on screen (a Drive id or "root"). */
  folderId: string;
  /** Direct subfolders an upload can be moved to; empty hides the Folder button. */
  subfolders: FolderChoice[];
  onHeight: (px: number) => void;
}) {
  // A tray replacing one that was on screen (folder change) appears without sliding in again.
  const [animate] = useState(() => !store.filesTrayShown);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [moveMenu, setMoveMenu] = useState<string[] | null>(null);
  const [songPicker, setSongPicker] = useState<string[] | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<string[] | null>(null);
  const [songTitles, setSongTitles] = useState<Map<string, string>>(new Map());

  const keys = useMemo(() => entries.map((e) => e.key), [entries]);
  // Selection survives only for entries still in the queue.
  const live = useMemo(
    () => new Set([...selected].filter((k) => keys.includes(k))),
    [selected, keys],
  );
  const allSelected = keys.length > 0 && keys.every((k) => live.has(k));
  // The Folder and Song buttons act on the selected tiles, or on every tile when none is selected.
  const scope = () => (live.size > 0 ? [...live] : keys);

  const folderNames = useMemo(
    () => new Map(subfolders.map((f) => [f.id, f.name])),
    [subfolders],
  );
  const choices: FolderChoice[] = [
    { id: folderId, name: "This folder" },
    ...subfolders,
  ];

  const toggle = (key: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(key)) next.add(key);
      return next;
    });

  function commitRename(key: string, name: string | null) {
    setEditingKey(null);
    const next = name?.trim();
    const entry = entries.find((e) => e.key === key);
    if (!next || !entry || next === entry.fileName) return;
    store.patch([key], { fileName: next });
  }

  const pickFolder = (id: string) => {
    if (moveMenu) store.patch(moveMenu, { driveFolderId: id });
    setMoveMenu(null);
    setSelected(new Set());
  };

  const singleSong =
    songPicker?.length === 1
      ? (entries.find((e) => e.key === songPicker[0])?.songId ?? null)
      : null;

  return (
    <>
      <UploadTray
        animate={animate}
        entries={entries}
        selected={live}
        editingKey={editingKey}
        songTitle={(id) => (id ? (songTitles.get(id) ?? null) : null)}
        folderTitle={(e) =>
          e.driveFolderId && e.driveFolderId !== folderId
            ? (folderNames.get(e.driveFolderId) ?? "Another folder")
            : null
        }
        allSelected={allSelected}
        onSelectAll={() => setSelected(toggleAll(live, keys))}
        onToggle={toggle}
        onStartRename={setEditingKey}
        onRename={commitRename}
        onRetry={(key) => store.retry(key)}
        onCancel={(key) => setConfirmCancel([key])}
        noFolder={subfolders.length === 0}
        onPickFolder={() => setMoveMenu(scope())}
        onPickSong={() => setSongPicker(scope())}
        onCancelAll={() => store.cancel(keys)}
        onDismissDone={() => store.dismiss(keys)}
        onReadd={() => {}}
        onHeight={onHeight}
        className="bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom))] md:bottom-0"
        cancelAllDescription="Unfinished uploads will be stopped and discarded."
      />

      <BottomDrawer
        open={!!moveMenu}
        onOpenChange={(o) => !o && setMoveMenu(null)}
        title="Upload to folder"
      >
        <ul className="flex flex-col gap-2">
          {choices.map((f) => (
            <li key={f.id}>
              <Button
                variant="outline"
                className="h-12 w-full min-w-0 justify-start"
                aria-label={`Upload to ${f.name}`}
                title={f.name}
                onClick={() => pickFolder(f.id)}
              >
                <FolderInput /> <span className="truncate">{f.name}</span>
              </Button>
            </li>
          ))}
        </ul>
      </BottomDrawer>

      <SongPickerDrawer
        bandId={bandId}
        open={!!songPicker}
        onOpenChange={(o) => !o && setSongPicker(null)}
        currentSongId={singleSong}
        onClear={() => {
          if (songPicker) store.patch(songPicker, { songId: null });
          setSongPicker(null);
          setSelected(new Set());
        }}
        onPick={(song) => {
          if (songPicker) {
            store.patch(songPicker, { songId: song.id });
            setSongTitles((prev) => new Map(prev).set(song.id, song.title));
          }
          setSongPicker(null);
          setSelected(new Set());
        }}
      />

      <ConfirmDialog
        open={!!confirmCancel}
        onOpenChange={(o) => !o && setConfirmCancel(null)}
        title="Cancel this upload?"
        description="Stop the upload and discard what was sent so far?"
        confirmLabel="Cancel upload"
        destructive
        onConfirm={() => {
          if (confirmCancel) store.cancel(confirmCancel);
          setConfirmCancel(null);
        }}
      />
    </>
  );
}
