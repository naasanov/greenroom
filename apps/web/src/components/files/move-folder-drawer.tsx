"use client";

import { ChevronRight, Folder } from "lucide-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import type { FileEntry } from "@greenroom/shared";
import { BottomDrawer } from "@/components/app/bottom-drawer";
import { Button } from "@/components/ui/button";
import { filesFolderQuery } from "@/lib/queries/files";
import { cn } from "@/lib/utils";

interface Destination {
  id: string;
  name: string;
}

/** Re-asserts focus on the picker for a few frames so a closing menu's deferred focus return loses. */
function useDrawerFocus(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let frames = 0;
    let settled = 0;
    let id = 0;
    const tick = () => {
      const active = document.activeElement;
      const drawer = el.closest('[role="dialog"]');
      const stray =
        !active ||
        active === document.body ||
        (!!drawer && (active === drawer || !drawer.contains(active)));
      if (active !== el && stray) el.focus({ preventScroll: true });
      if (document.activeElement === el) settled += 1;
      else if (settled > 0) return;
      if (settled > 10 || ++frames >= 30) return;
      id = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(id);
  }, [ref]);
}

/** Rows and path placeholder that hold the picker's height while a listing loads. */
function PickerSkeleton() {
  return (
    <div
      role="status"
      aria-label="Loading folders"
      className="flex flex-col gap-3"
    >
      <div className="h-5 w-40 animate-pulse rounded bg-muted/60 motion-reduce:animate-none" />
      <div className="flex flex-col gap-1">
        {Array.from({ length: 6 }, (_, i) => (
          <div
            key={i}
            className="h-11 animate-pulse rounded-xl bg-muted/60 motion-reduce:animate-none"
          />
        ))}
      </div>
    </div>
  );
}

function FolderPicker({
  bandId,
  targets,
  currentFolderId,
  startAt,
  saving,
  error,
  onMove,
}: {
  bandId: string;
  targets: FileEntry[];
  currentFolderId: string;
  startAt: string;
  saving: boolean;
  error: string | null;
  onMove: (to: Destination) => void;
}) {
  const [at, setAt] = useState(startAt);
  const listing = useQuery({
    ...filesFolderQuery(bandId, at),
    gcTime: 0,
    retry: false,
    placeholderData: keepPreviousData,
  });
  // The previous folder stays on screen while the next one loads.
  const stale = listing.isPlaceholderData;
  const rootRef = useRef<HTMLDivElement>(null);
  useDrawerFocus(rootRef);
  const data = listing.data;
  const moving = new Set(targets.map((t) => t.id));
  // Gig folders, the gigs root and Profile photos are not destinations.
  const folders = (data?.items ?? []).filter(
    (i) =>
      i.kind === "folder" &&
      !i.gig &&
      !i.isGigsRoot &&
      !i.isPhotosFolder &&
      !moving.has(i.id),
  );
  const here = !!data && data.folder.id === currentFolderId;
  const blocked = !!data && data.folder.isGigsRoot;
  return (
    <div
      ref={rootRef}
      tabIndex={-1}
      data-testid="move-picker"
      className="flex min-h-full flex-col gap-3 outline-none"
    >
      {!data && !listing.isError ? <PickerSkeleton /> : null}
      {data ? (
        <nav
          aria-label="Destination path"
          className="flex flex-wrap items-center gap-x-1 text-sm"
        >
          {data.breadcrumbs.map((c, i) => {
            const last = i === data.breadcrumbs.length - 1;
            return (
              <span key={c.id} className="flex items-center gap-1">
                {i > 0 ? (
                  <ChevronRight className="size-3.5 text-muted-foreground" />
                ) : null}
                {last ? (
                  <span
                    aria-current="page"
                    className="max-w-[12rem] truncate font-medium"
                  >
                    {i === 0 ? "Files" : c.name}
                  </span>
                ) : (
                  <button
                    type="button"
                    onClick={() => setAt(c.id)}
                    className="max-w-[12rem] truncate rounded text-muted-foreground hover:text-foreground"
                  >
                    {i === 0 ? "Files" : c.name}
                  </button>
                )}
              </span>
            );
          })}
        </nav>
      ) : null}
      {listing.isError ? (
        <div className="flex flex-col items-start gap-2 py-4">
          <p role="alert" className="text-sm text-destructive">
            Could not load folders.
          </p>
          <Button variant="outline" onClick={() => void listing.refetch()}>
            Retry
          </Button>
        </div>
      ) : !data ? null : folders.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">
          No folders here.
        </p>
      ) : (
        <ul
          aria-busy={stale}
          className={cn(
            "flex flex-col transition-opacity",
            stale && "opacity-50",
          )}
        >
          {folders.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                data-testid="move-folder-option"
                data-name={f.name}
                aria-label={`Open ${f.name}`}
                onClick={() => setAt(f.id)}
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 rounded-xl px-1 text-left hover:bg-muted",
                )}
              >
                <Folder className="size-5 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 truncate text-sm">
                  {f.name}
                </span>
                <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <Button
        disabled={saving || !data || stale || here || blocked}
        onClick={() =>
          data &&
          onMove({
            id: data.folder.id,
            name: data.folder.isRoot ? "Files" : data.folder.name,
          })
        }
        className="sticky bottom-0 mt-auto"
      >
        {here ? "Already here" : "Move here"}
      </Button>
    </div>
  );
}

/** Folder picker over the Files tree; "Move here" moves the targets into the folder being shown. */
export function MoveFolderDrawer({
  bandId,
  targets,
  currentFolderId,
  startAt,
  saving,
  error,
  onMove,
  onClose,
}: {
  bandId: string;
  targets: FileEntry[] | null;
  /** Drive id of the folder the Files view is showing, where the picker starts. */
  currentFolderId: string;
  /** The listing key the Files view already has cached ("root" or a Drive id), so the picker opens without a fetch. */
  startAt: string;
  saving: boolean;
  error: string | null;
  onMove: (to: Destination) => void;
  onClose: () => void;
}) {
  const [shown, setShown] = useState(targets);
  if (targets && targets !== shown) setShown(targets);
  return (
    <BottomDrawer
      open={!!targets}
      onOpenChange={(o) => !o && onClose()}
      title="Move to folder"
      description={
        shown
          ? shown.length === 1
            ? shown[0]!.name
            : `${shown.length} items`
          : undefined
      }
      tall
    >
      {shown ? (
        <FolderPicker
          key={shown.map((e) => e.id).join(",")}
          bandId={bandId}
          targets={shown}
          currentFolderId={currentFolderId}
          startAt={startAt}
          saving={saving}
          error={error}
          onMove={onMove}
        />
      ) : null}
    </BottomDrawer>
  );
}
