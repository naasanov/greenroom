"use client";

import {
  ChevronRight,
  Download,
  ExternalLink,
  File as FileIcon,
  Folder,
  Plus,
  Unlink,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { FileEntry, SongFile } from "@greenroom/shared";
import { Toast } from "@/components/files/files-toast";
import { useFileDownload } from "@/components/files/use-file-download";
import {
  driveOpenUrl,
  entryHref,
  isGoogleDoc,
  previewKind,
} from "@/components/files/file-utils";
import { FolderPickerDialog } from "@/components/google/folder-picker-dialog";
import { Button } from "@/components/ui/button";
import { useSongFiles, useUnlinkSongFile } from "@/lib/queries/drive-browse";
import { filesContentUrl, useSetFileSongs } from "@/lib/queries/files";
import { useFileParam } from "@/lib/use-file-param";

/** The slice of a file entry the viewer and type detection read. */
export function toEntry(file: SongFile): FileEntry {
  return {
    id: file.driveFileId,
    name: file.name,
    kind: file.isFolder ? "folder" : "file",
    mimeType: file.mimeType,
    sizeBytes: file.sizeBytes,
    modifiedTime: file.modifiedTime ?? "",
    thumbnailAvailable: file.thumbnailAvailable,
    isGigsRoot: false,
    isPhotosFolder: false,
    gig: file.gig,
    songLinks: [],
  };
}

/** Images and audio open in the in-app viewer; everything else opens outside it. */
function opensInApp(file: SongFile): boolean {
  const kind = previewKind(toEntry(file));
  return (
    file.available && !file.isFolder && (kind === "image" || kind === "audio")
  );
}

/** Folder groups first, each with the files it auto-added, then the hand-linked files. */
function groupSongFiles(list: SongFile[]) {
  const folders = list.filter((f) => f.isFolder);
  const folderIds = new Set(folders.map((f) => f.driveFileId));
  return {
    groups: folders.map((folder) => ({
      folder,
      autoAdded: list.filter(
        (f) => !f.isFolder && f.sourceFolderId === folder.driveFileId,
      ),
    })),
    // A hand link has no source folder, so it stays out of every group.
    ungrouped: list.filter(
      (f) =>
        !f.isFolder && !(f.sourceFolderId && folderIds.has(f.sourceFolderId)),
    ),
  };
}

/** The files the viewer steps through, in the order the section lists them. */
export function openableSongFiles(list: SongFile[]): SongFile[] {
  const { groups, ungrouped } = groupSongFiles(list);
  return [...groups.flatMap((g) => g.autoAdded), ...ungrouped].filter(
    opensInApp,
  );
}

function FileRow({
  bandId,
  file,
  busy,
  onUnlink,
  onOpen,
  toggle,
}: {
  bandId: string;
  file: SongFile;
  busy: boolean;
  onUnlink: () => void;
  /** Opens a file in the in-app viewer. */
  onOpen: (fileId: string) => void;
  /** Collapse control for a folder group, rendered before the icon. */
  toggle?: { expanded: boolean; onToggle: () => void };
}) {
  const Icon = file.isFolder ? Folder : FileIcon;
  const muted = !file.available;
  const [toast, setToast] = useState<string | null>(null);
  const download = useFileDownload(bandId, setToast);
  const entry = toEntry(file);
  const inApp = opensInApp(file);
  return (
    <div
      data-testid="song-file"
      data-name={file.name}
      data-available={file.available ? "true" : "false"}
      className="flex items-center gap-2 rounded-xl border bg-card px-3 py-2 text-sm"
    >
      {toggle ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="-ml-1.5"
          aria-label={`${toggle.expanded ? "Collapse" : "Expand"} ${file.name}`}
          aria-expanded={toggle.expanded}
          onClick={toggle.onToggle}
        >
          <ChevronRight
            className={`transition-transform duration-200 motion-reduce:transition-none ${toggle.expanded ? "rotate-90" : ""}`}
          />
        </Button>
      ) : null}
      <Icon
        className={`size-4 shrink-0 ${muted ? "text-muted-foreground/60" : "text-muted-foreground"}`}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        {inApp ? (
          <button
            type="button"
            aria-label={`Open ${file.name}`}
            onClick={() => onOpen(file.driveFileId)}
            className="truncate text-left font-medium hover:underline"
          >
            {file.name}
          </button>
        ) : file.available && !file.isFolder ? (
          <a
            href={
              isGoogleDoc(entry)
                ? driveOpenUrl(entry)
                : filesContentUrl(bandId, file.driveFileId)
            }
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${file.name}`}
            className="truncate font-medium hover:underline"
          >
            {file.name}
          </a>
        ) : file.available && file.isFolder ? (
          <Link
            href={entryHref(entry) ?? "/files"}
            aria-label={`Open ${file.name}`}
            className="truncate font-medium hover:underline"
          >
            {file.name}
          </Link>
        ) : (
          <span
            className={`truncate font-medium ${muted ? "text-muted-foreground" : ""}`}
          >
            {file.name}
          </span>
        )}
        {muted ? (
          <span className="text-xs text-muted-foreground">
            File unavailable
          </span>
        ) : file.gig ? (
          <span className="truncate text-xs text-muted-foreground">
            {file.gig.title}
          </span>
        ) : null}
      </div>
      {file.available ? (
        <Button variant="ghost" size="icon-sm" asChild>
          <a
            href={driveOpenUrl(entry)}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Open in Drive"
          >
            <ExternalLink />
          </a>
        </Button>
      ) : null}
      {file.available && !file.isFolder && !isGoogleDoc(entry) ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Download ${file.name}`}
          onClick={() =>
            void download({ id: file.driveFileId, name: file.name })
          }
        >
          <Download />
        </Button>
      ) : null}
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Unlink ${file.name}`}
        disabled={busy}
        onClick={onUnlink}
      >
        <Unlink />
      </Button>
      {toast
        ? createPortal(
            <Toast text={toast} onDismiss={() => setToast(null)} />,
            document.body,
          )
        : null}
    </div>
  );
}

/** A linked folder row with the files it auto-added nested under a collapsible rail. */
function FolderGroup({
  bandId,
  folder,
  autoAdded,
  busy,
  onUnlink,
  onOpen,
}: {
  bandId: string;
  folder: SongFile;
  autoAdded: SongFile[];
  busy: boolean;
  onUnlink: (file: SongFile) => void;
  onOpen: (fileId: string) => void;
}) {
  const [expanded, setExpanded] = useState(true);
  // `mounted` keeps the list in the DOM until the close transition ends.
  const [mounted, setMounted] = useState(true);
  // `open` drives the grid-rows transition; it trails `expanded` by a frame on expand.
  const [open, setOpen] = useState(true);

  useEffect(() => {
    if (!expanded || open) return;
    // Two frames, so the browser styles the 0fr state before the 1fr target.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setOpen(true));
    });
    return () => cancelAnimationFrame(frame);
  }, [expanded, open]);

  function onToggle() {
    if (expanded) {
      setExpanded(false);
      setOpen(false);
      // No transition fires under reduced motion, so unmount right away.
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
        setMounted(false);
      }
    } else {
      setExpanded(true);
      setMounted(true);
    }
  }

  return (
    <li className="flex min-w-0 flex-col gap-1.5">
      <FileRow
        bandId={bandId}
        file={folder}
        busy={busy}
        onUnlink={() => onUnlink(folder)}
        onOpen={onOpen}
        toggle={autoAdded.length > 0 ? { expanded, onToggle } : undefined}
      />
      {mounted && autoAdded.length > 0 ? (
        <div
          inert={!expanded}
          aria-hidden={!expanded}
          onTransitionEnd={(e) => {
            if (e.target === e.currentTarget && !expanded) setMounted(false);
          }}
          className={`grid transition-[grid-template-rows,opacity] duration-200 ease-out motion-reduce:transition-none ${open ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"}`}
        >
          <ul
            data-testid="song-folder-files"
            className="ml-4 flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden border-l-2 pl-2"
          >
            {autoAdded.map((f) => (
              <li key={f.id} className="min-w-0">
                <FileRow
                  bandId={bandId}
                  file={f}
                  busy={busy}
                  onUnlink={() => onUnlink(f)}
                  onOpen={onOpen}
                />
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

/** Drive files and folders linked to the song, with unlink and an add picker. */
export function SongFiles({
  bandId,
  songId,
}: {
  bandId: string;
  songId: string;
}) {
  const files = useSongFiles(bandId, songId);
  const { open } = useFileParam(songId);
  const setSongs = useSetFileSongs(bandId, songId);
  const unlinkFile = useUnlinkSongFile(bandId, songId);
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function unlink(file: SongFile) {
    setError(null);
    unlinkFile.mutate(file.driveFileId, {
      onError: () => setError("Could not unlink that file. Please try again."),
    });
  }

  const list = files.data ?? [];
  const busy = setSongs.isPending || unlinkFile.isPending;
  const { groups, ungrouped } = groupSongFiles(list);
  return (
    <section className="flex flex-col gap-1.5" data-testid="song-files">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">Files</h3>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            setError(null);
            setAdding(true);
          }}
        >
          <Plus />
          Add file
        </Button>
      </div>
      {files.isError ? (
        <p role="alert" className="text-sm text-destructive">
          Could not load files.
        </p>
      ) : list.length === 0 && !files.isPending ? (
        <p className="text-sm text-muted-foreground">No files linked.</p>
      ) : (
        <ul className="flex flex-col gap-1.5">
          {groups.map(({ folder, autoAdded }) => (
            <FolderGroup
              key={folder.id}
              bandId={bandId}
              folder={folder}
              autoAdded={autoAdded}
              busy={busy}
              onUnlink={unlink}
              onOpen={open}
            />
          ))}
          {ungrouped.map((f) => (
            <li key={f.id} className="min-w-0">
              <FileRow
                bandId={bandId}
                file={f}
                busy={busy}
                onUnlink={() => unlink(f)}
                onOpen={open}
              />
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <FolderPickerDialog
        bandId={bandId}
        open={adding}
        onOpenChange={setAdding}
        mode="any"
        title="Add a file or folder"
        description="Pick a file or folder from your band's Drive to link to this song."
        pending={setSongs.isPending}
        error={error}
        onSelect={(id, _name, entry) => {
          setError(null);
          const existing = entry?.songLinks.map((l) => l.songId) ?? [];
          setSongs.mutate(
            {
              fileId: id,
              songIds: [...new Set([...existing, songId])],
            },
            {
              onSuccess: () => setAdding(false),
              onError: () =>
                setError("Could not link that file. Please try again."),
            },
          );
        }}
      />
    </section>
  );
}
