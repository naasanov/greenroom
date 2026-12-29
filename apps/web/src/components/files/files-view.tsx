"use client";

import {
  CheckSquare,
  Download,
  ExternalLink,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Grid2x2,
  Grid3x3,
  List,
  Music2,
  Trash2,
  Upload,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { FileEntry } from "@greenroom/shared";
import { FILES_ERROR_CODES, MEDIA_ERROR_CODES } from "@greenroom/shared";
import { ConfirmDialog } from "@/components/app/confirm-dialogs";
import { EmptyState } from "@/components/app/empty-state";
import { Fab } from "@/components/app/fab";
import { SelectionBar } from "@/components/app/selection-bar";
import {
  SegmentedToggle,
  type SegmentedOption,
} from "@/components/app/segmented-toggle";
import { DriveLinkPrompt } from "@/components/google/drive-link-prompt";
import { GoogleLinkReturn } from "@/components/google/google-link-return";
import { openMediaView } from "@/components/media/media-gallery-page";
import { Button } from "@/components/ui/button";
import { isApiError } from "@/lib/api";
import {
  useCreateFilesFolder,
  useFilesFolder,
  useRenameFile,
  useAddSongsToFiles,
  useSetFileSongs,
  useTrashFiles,
} from "@/lib/queries/files";
import { useDriveStatus, useGoogleIntegrations } from "@/lib/queries/google";
import { useFileParam } from "@/lib/use-file-param";
import { createLocalChoice } from "@/lib/use-local-choice";
import { cn } from "@/lib/utils";
import { Breadcrumbs, crumbLabel } from "./breadcrumbs";
import { FileRow, FileTile, type EntryProps } from "./file-entry";
import { FilesSkeleton } from "./files-skeleton";
import { FileViewer } from "./file-viewer";
import { Toast } from "./files-toast";
import { dragGroup } from "./drag-group";
import { FilesDnd } from "./files-dnd";
import { MoveFolderDrawer } from "./move-folder-drawer";
import { useFilesDownload } from "./use-files-download";
import { useFilesMove } from "./use-files-move";
import { useFileDownload } from "./use-file-download";
import {
  driveOpenUrl,
  entryHref,
  fileLinkPath,
  isGoogleDoc,
  isProtected,
} from "./file-utils";
import type { EntryActions } from "./item-menu";
import { LinkGigDialog } from "./link-gig-dialog";
import { LinkSongsDrawer, type LinkSongsTarget } from "./link-songs-drawer";
import { NameDialog, type NameDialogState } from "./name-dialog";
import { useCanonicalFolderUrl } from "./use-canonical-folder-url";
import { useFilesUpload } from "./use-files-upload";

/** "grid" is the large-previews grid; the value predates the compact option. */
type FilesViewMode = "list" | "grid" | "compact";

const useViewChoice = createLocalChoice<FilesViewMode>(
  "gr-files-view",
  ["list", "grid", "compact"],
  "list",
);

const VIEW_OPTIONS: SegmentedOption<FilesViewMode>[] = [
  { value: "list", label: "List", icon: <List />, iconOnly: true },
  {
    value: "grid",
    label: "Large previews",
    icon: <Grid2x2 />,
    iconOnly: true,
  },
  {
    value: "compact",
    label: "Compact previews",
    icon: <Grid3x3 />,
    iconOnly: true,
  },
];

const PROTECTED_HINT = "Delete the gig to remove its folder";
const PROTECTED_ERROR =
  "Gig folders, the gigs folder, and Profile photos can't be moved to trash.";

/** Folder browser: breadcrumbs, list or grid, and the New, rename, trash and song-link flows. */
export function FilesView({
  bandId,
  folderId,
  onMissing,
}: {
  bandId: string;
  folderId: string;
  /** Set while the route holds another possible Drive id to try after a 404. */
  onMissing?: () => void;
}) {
  const router = useRouter();
  const file = useFileParam();
  const integrations = useGoogleIntegrations(bandId);
  const drive = integrations.data?.drive;
  const driveReady = drive ? drive.linked && !!drive.folderId : undefined;
  // Holds through refetches of a failed status, so the listing stays enabled and the prompt mounted.
  const statusFailed = !drive && integrations.errorUpdatedAt > 0;
  const driveFolderUrl = useDriveStatus(bandId, driveReady === true).data
    ?.folderUrl;
  const listing = useFilesFolder(
    bandId,
    folderId,
    driveReady === true || statusFailed,
  );
  // A 409 beside a ready status means one answer is out of date: both are asked once more.
  // Only a successful listing re-arms this, so a lasting 409 cannot loop.
  const conflicting = driveReady === true && isApiError(listing.error, 409);
  const reconciled = useRef(false);
  const listed = listing.isSuccess;
  const { refetch: refetchStatus } = integrations;
  const { refetch: refetchListing } = listing;
  useEffect(() => {
    if (listed) reconciled.current = false;
    if (!conflicting || reconciled.current) return;
    reconciled.current = true;
    void refetchStatus();
    void refetchListing();
  }, [listed, conflicting, refetchStatus, refetchListing]);
  const missing = isApiError(listing.error, 404);
  useEffect(() => {
    if (missing) onMissing?.();
  }, [missing, onMissing]);
  useCanonicalFolderUrl(listing.data);
  const [view, setView] = useViewChoice();
  const upload = useFilesUpload(bandId);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const createFolder = useCreateFilesFolder(bandId);
  const rename = useRenameFile(bandId);
  const trash = useTrashFiles(bandId);
  const setSongs = useSetFileSongs(bandId);
  const addSongs = useAddSongsToFiles(bandId);

  const [toast, setToast] = useState<string | null>(null);
  const downloadFile = useFileDownload(bandId, setToast);
  const [menuId, setMenuId] = useState<string | null>(null);
  const [nameDialog, setNameDialog] = useState<NameDialogState | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [linkTarget, setLinkTarget] = useState<LinkSongsTarget | null>(null);
  const [gigTarget, setGigTarget] = useState<FileEntry | null>(null);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [trashTargets, setTrashTargets] = useState<FileEntry[]>([]);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const data = listing.data;
  const items = data?.items ?? [];
  // A link never opens a Google document; a tap does when its Drive tab is blocked.
  const viewable = items.filter(
    (i) =>
      i.kind === "file" &&
      (!isGoogleDoc(i) || (i.id === file.id && !file.fromLink)),
  );
  const viewerIndex = viewable.findIndex((i) => i.id === file.id);

  // A `?file=` naming nothing this folder can show (missing, trashed) is dropped.
  const dead = !!file.id && !!data && !listing.isFetching && viewerIndex < 0;
  const { close: closeViewer } = file;
  useEffect(() => {
    if (dead) closeViewer();
  }, [dead, closeViewer]);

  const dropFolder = (e: React.DragEvent): string | null => {
    const hasFiles = Array.from(e.dataTransfer.types).includes("Files");
    if (!hasFiles || !data) return null;
    const row = (e.target as HTMLElement).closest<HTMLElement>(
      "[data-drop-folder]",
    );
    return row?.dataset.dropFolder ?? folderId;
  };

  const toggle = (entry: FileEntry) => {
    if (isProtected(entry)) {
      setToast(PROTECTED_HINT);
      return;
    }
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(entry.id)) next.add(entry.id);
      return next;
    });
  };
  const stopSelecting = () => {
    setSelecting(false);
    setSelected(new Set());
  };

  // Google documents open in Drive; the viewer shows only if the popup is blocked.
  const openFile = (e: FileEntry) => {
    const tab = isGoogleDoc(e) ? window.open(driveOpenUrl(e), "_blank") : null;
    if (tab) tab.opener = null;
    else file.open(e.id);
  };

  const mover = useFilesMove(bandId, setToast, stopSelecting);
  // Folder rows and breadcrumb segments take drops; the current folder does nothing.
  const dropOnTarget = (draggedId: string, targetId: string) => {
    const crumbs = data?.breadcrumbs ?? [];
    const ci = crumbs.findIndex((x) => x.id === targetId);
    const folder =
      items.find((i) => i.id === targetId) ??
      (ci >= 0 ? { id: targetId, name: crumbLabel(crumbs[ci]!, ci) } : null);
    if (!folder || targetId === data?.folder.id) return;
    void mover.dropOn(draggedId, folder, items, selecting ? selected : null);
  };
  const filesDownload = useFilesDownload(bandId, setToast);
  const busy = mover.pending || filesDownload.pending;

  // Everything per folder clears when the route moves to another one.
  const [shownFolder, setShownFolder] = useState(folderId);
  if (shownFolder !== folderId) {
    setShownFolder(folderId);
    setDropTarget(null);
    setToast(null);
    setMenuId(null);
    setNameDialog(null);
    setNameError(null);
    setLinkTarget(null);
    setGigTarget(null);
    setLinkError(null);
    setTrashTargets([]);
    setSelecting(false);
    setSelected(new Set());
    mover.close();
  }
  // Mutation state and an in-flight move belong to the folder they started in.
  const previousFolder = useRef(folderId);
  const { reset: resetMover } = mover;
  const { reset: resetCreate } = createFolder;
  const { reset: resetRename } = rename;
  const { reset: resetTrash } = trash;
  const { reset: resetSetSongs } = setSongs;
  const { reset: resetAddSongs } = addSongs;
  useEffect(() => {
    if (previousFolder.current === folderId) return;
    previousFolder.current = folderId;
    reconciled.current = false;
    resetMover();
    resetCreate();
    resetRename();
    resetTrash();
    resetSetSongs();
    resetAddSongs();
    window.scrollTo({ top: 0, left: 0, behavior: "instant" });
  }, [
    folderId,
    resetMover,
    resetCreate,
    resetRename,
    resetTrash,
    resetSetSongs,
    resetAddSongs,
  ]);

  const actions: EntryActions = {
    onOpen: (e) => {
      const href = entryHref(e);
      if (e.gig) openMediaView(router, e.gig.id);
      else if (href) router.push(href);
      else openFile(e);
    },
    onRename: (e) => {
      setNameError(null);
      setNameDialog({ kind: "rename", fileId: e.id, name: e.name });
    },
    onDownload: (e) => void filesDownload.download([e]),
    onMove: (e) => mover.open([e]),
    onLinkSongs: (e) => {
      setLinkError(null);
      setLinkTarget({ entries: [e], mode: "replace" });
    },
    onLinkGig: setGigTarget,
    onCopyLink: (e) => {
      const url = `${window.location.origin}${fileLinkPath(folderId, e.id, data?.folder.name)}`;
      const copy = navigator.clipboard?.writeText(url);
      if (!copy) return setToast("Could not copy the link.");
      copy.then(
        () => setToast("Link copied"),
        () => setToast("Could not copy the link."),
      );
    },
    onTrash: (e) => setTrashTargets([e]),
  };

  function submitName(name: string) {
    if (!nameDialog || !data) return;
    const done = {
      onSuccess: () => setNameDialog(null),
      onError: () => setNameError("Could not save that name."),
    };
    if (nameDialog.kind === "create") {
      createFolder.mutate({ parentId: data.folder.id, name }, done);
    } else {
      rename.mutate({ fileId: nameDialog.fileId, name }, done);
    }
  }

  function confirmTrash() {
    const ids = trashTargets.map((t) => t.id);
    trash.mutate(ids, {
      onSuccess: () => {
        stopSelecting();
        setToast(
          ids.length === 1 ? "Moved to trash" : `Moved ${ids.length} to trash`,
        );
      },
      onError: (e) =>
        setToast(
          isApiError(e, 409) && e.code === FILES_ERROR_CODES.gigFolderProtected
            ? PROTECTED_ERROR
            : "Could not move to trash.",
        ),
    });
  }

  function saveSongLinks(songIds: string[]) {
    if (!linkTarget) return;
    const failed = () => setLinkError("Could not save the song links.");
    if (linkTarget.mode === "replace") {
      setSongs.mutate(
        { fileId: linkTarget.entries[0]!.id, songIds },
        { onSuccess: () => setLinkTarget(null), onError: failed },
      );
      return;
    }
    const count = linkTarget.entries.length;
    addSongs.mutate(
      { folderId, fileIds: linkTarget.entries.map((e) => e.id), songIds },
      {
        onSuccess: () => {
          setLinkTarget(null);
          stopSelecting();
          setToast(
            `Linked ${songIds.length === 1 ? "1 song" : `${songIds.length} songs`} to ${count === 1 ? "1 item" : `${count} items`}`,
          );
        },
        onError: failed,
      },
    );
  }

  function newFolder() {
    setNameError(null);
    setNameDialog({ kind: "create" });
  }

  // The integrations status decides; a listing 409 counts only while that status is unavailable.
  const unlinked =
    driveReady === false || (statusFailed && isApiError(listing.error, 409));

  let body;
  if (unlinked) {
    body = <DriveLinkPrompt bandId={bandId} />;
  } else if (!drive && !statusFailed && !data) {
    // A cached listing error waits for the status before it is shown.
    body = <FilesSkeleton />;
  } else if (missing && onMissing) {
    body = <FilesSkeleton />;
  } else if (missing) {
    body = (
      <EmptyState
        icon={FolderOpen}
        title="Folder not found"
        description="It may have been moved or deleted."
        action={
          <Button asChild variant="outline">
            <Link href="/files">Back to Files</Link>
          </Button>
        }
      />
    );
  } else if (listing.isError) {
    body = (
      <EmptyState
        icon={FolderOpen}
        title="Could not load files"
        description={
          isApiError(listing.error, 503) &&
          listing.error.code === MEDIA_ERROR_CODES.driveUnavailable
            ? "Google Drive is not responding right now. Try again in a moment."
            : "Check your connection and try again."
        }
        action={
          <Button
            variant="outline"
            onClick={() => {
              void refetchStatus();
              void refetchListing();
            }}
          >
            Retry
          </Button>
        }
      />
    );
  } else if (!data) {
    body = <FilesSkeleton />;
  } else if (items.length === 0) {
    body = (
      <EmptyState
        icon={FolderOpen}
        title="This folder is empty"
        description="Create a folder or upload files to get started."
      />
    );
  } else {
    const rowProps = (entry: FileEntry): EntryProps => ({
      bandId,
      entry,
      selecting,
      selected: selected.has(entry.id),
      dropActive: dropTarget === entry.id,
      menuOpen: menuId === entry.id,
      onMenuOpenChange: (open) => setMenuId(open ? entry.id : null),
      onToggle: () => toggle(entry),
      onLongPress: () => {
        if (!canAct) return;
        // Protected entries cannot be selected, so a press only shows the hint.
        if (isProtected(entry)) return setToast(PROTECTED_HINT);
        setSelecting(true);
        toggle(entry);
      },
      onOpenFile: openFile,
      actions,
    });
    body = (
      <>
        {view !== "list" ? (
          <ul
            data-testid="files-grid"
            data-density={view}
            className={cn(
              "grid",
              view === "compact"
                ? "grid-cols-3 gap-2 sm:grid-cols-5 lg:grid-cols-7 xl:grid-cols-9"
                : "grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5",
            )}
          >
            {items.map((e) => (
              <FileTile
                key={e.id}
                {...rowProps(e)}
                compact={view === "compact"}
              />
            ))}
          </ul>
        ) : (
          <div className="overflow-hidden rounded-2xl border bg-card">
            <div
              aria-hidden
              className="hidden grid-cols-[minmax(0,1fr)_minmax(0,14rem)_8rem_5rem_2.75rem] gap-x-3 border-b px-3 py-2 text-xs font-medium text-muted-foreground md:grid"
            >
              <span>Name</span>
              <span>Songs</span>
              <span>Modified</span>
              <span>Size</span>
              <span />
            </div>
            <ul data-testid="files-list">
              {items.map((e) => (
                <FileRow key={e.id} {...rowProps(e)} />
              ))}
            </ul>
          </div>
        )}
        {data.truncated ? (
          <p className="mt-3 text-center text-xs text-muted-foreground">
            Showing the first 1000 items.
          </p>
        ) : null}
      </>
    );
  }

  const canAct = !!data && !unlinked;
  const selectedEntries = items.filter((i) => selected.has(i.id));

  return (
    <div
      data-testid="files-tab"
      className="pb-44 md:pb-28"
      onDragOver={(e) => {
        const target = dropFolder(e);
        if (target === null) return;
        e.preventDefault();
        setDropTarget(target);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          setDropTarget(null);
        }
      }}
      onDrop={(e) => {
        const target = dropFolder(e);
        setDropTarget(null);
        if (target === null) return;
        e.preventDefault();
        upload.startUpload(Array.from(e.dataTransfer.files), target);
      }}
    >
      <FilesDnd
        countFor={(id) =>
          dragGroup(id, items, selecting ? selected : null).length
        }
        onDrop={dropOnTarget}
      >
        <div className="mx-auto flex w-full max-w-5xl flex-col gap-3 p-3 md:p-4">
          <h1 className="sr-only">Files</h1>
          <GoogleLinkReturn bandId={bandId} />
          <div className="flex items-center gap-1">
            <div className="min-w-0 flex-1">
              {data ? <Breadcrumbs crumbs={data.breadcrumbs} /> : null}
            </div>
            {canAct ? (
              <div className="flex shrink-0 items-center">
                <SegmentedToggle
                  label="View"
                  value={view}
                  onValueChange={setView}
                  options={VIEW_OPTIONS}
                />
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label="Select items"
                  aria-pressed={selecting}
                  onClick={() =>
                    selecting ? stopSelecting() : setSelecting(true)
                  }
                  className={cn(
                    "text-muted-foreground",
                    selecting && "bg-gig-soft text-gig-soft-foreground",
                  )}
                >
                  <CheckSquare />
                </Button>
                {driveFolderUrl ? (
                  <Button
                    variant="ghost"
                    size="icon"
                    asChild
                    className="text-muted-foreground"
                  >
                    <a
                      href={driveFolderUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      aria-label="Open in Drive"
                    >
                      <ExternalLink />
                    </a>
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
          {upload.failed.length > 0 ? (
            <ul
              data-testid="files-upload-errors"
              className="flex flex-col gap-2"
            >
              {upload.failed.map((f) => (
                <li
                  key={f.key}
                  role="alert"
                  className="flex items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">
                      {f.fileName}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {f.error}
                    </span>
                  </span>
                  {f.retryable ? (
                    <Button
                      variant="outline"
                      size="sm"
                      aria-label={`Retry upload of ${f.fileName}`}
                      onClick={() => upload.retry(f.key)}
                    >
                      Retry
                    </Button>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label={`Dismiss upload of ${f.fileName}`}
                    onClick={() => upload.discard(f.key)}
                  >
                    Dismiss
                  </Button>
                </li>
              ))}
            </ul>
          ) : null}
          <div
            data-testid="files-drop-zone"
            data-dragging={dropTarget === folderId}
            className={cn(
              "rounded-2xl",
              dropTarget === folderId && "ring-2 ring-primary ring-offset-2",
            )}
          >
            {body}
          </div>
        </div>
      </FilesDnd>

      {canAct && !selecting ? (
        <Fab
          label="New"
          actions={[
            {
              key: "new-folder",
              label: "New folder",
              icon: <FolderPlus />,
              onSelect: newFolder,
            },
            {
              key: "upload",
              label: "Upload files",
              icon: <Upload />,
              onSelect: () => upload.openPicker(folderId),
            },
          ]}
        />
      ) : null}

      <SelectionBar
        count={selecting ? selected.size : 0}
        className="bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+0.75rem)] md:bottom-[calc(env(safe-area-inset-bottom)+0.75rem)]"
        onClear={stopSelecting}
        actions={[
          {
            key: "download",
            label: "Download",
            icon: <Download />,
            disabled: busy,
            onSelect: () => void filesDownload.download(selectedEntries),
          },
          {
            key: "link-songs",
            label: "Link to songs",
            icon: <Music2 />,
            overflow: true,
            disabled: busy,
            onSelect: () => {
              setLinkError(null);
              setLinkTarget({ entries: selectedEntries, mode: "add" });
            },
          },
          {
            key: "move",
            label: "Move to folder",
            icon: <FolderTree />,
            overflow: true,
            disabled: busy,
            onSelect: () => mover.open(selectedEntries),
          },
          {
            key: "trash",
            label: "Move to trash",
            icon: <Trash2 />,
            destructive: true,
            disabled: busy,
            onSelect: () => setTrashTargets(selectedEntries),
          },
        ]}
        // Icon-only keeps the bar compact beside the three-dots menu.
        labels={false}
      />

      <NameDialog
        state={nameDialog}
        pending={createFolder.isPending || rename.isPending}
        error={nameError}
        onSubmit={submitName}
        onClose={() => setNameDialog(null)}
      />
      <ConfirmDialog
        open={trashTargets.length > 0}
        onOpenChange={(o) => !o && setTrashTargets([])}
        title="Move to trash?"
        description={
          trashTargets.length === 1
            ? `"${trashTargets[0]!.name}" will move to the Google Drive trash, where it can be restored.`
            : `${trashTargets.length} items will move to the Google Drive trash, where they can be restored.`
        }
        confirmLabel="Move to trash"
        destructive
        onConfirm={confirmTrash}
      />
      <LinkGigDialog
        bandId={bandId}
        entry={gigTarget}
        onClose={() => setGigTarget(null)}
        onLinked={(name) => {
          setGigTarget(null);
          setToast(`Linked "${name}" to the gig`);
        }}
      />
      <LinkSongsDrawer
        bandId={bandId}
        target={linkTarget}
        saving={setSongs.isPending || addSongs.isPending}
        error={linkError}
        onClose={() => setLinkTarget(null)}
        onSave={saveSongLinks}
      />
      <MoveFolderDrawer
        bandId={bandId}
        targets={mover.targets}
        currentFolderId={data?.folder.id ?? folderId}
        startAt={folderId}
        saving={mover.pending}
        error={mover.error}
        onMove={(to) => void mover.submit(to)}
        onClose={mover.close}
      />
      {viewerIndex >= 0 ? (
        <FileViewer
          bandId={bandId}
          entries={viewable}
          index={viewerIndex}
          actions={actions}
          onIndexChange={(i) => file.show(viewable[i]!.id)}
          onDownload={downloadFile}
          onClose={closeViewer}
        />
      ) : null}
      {toast ? <Toast text={toast} onDismiss={() => setToast(null)} /> : null}
    </div>
  );
}
