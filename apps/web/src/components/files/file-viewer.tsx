"use client";

import { Download, ExternalLink, FileQuestion } from "lucide-react";
import { useRef } from "react";
import type { FileEntry } from "@greenroom/shared";
import { AudioPlayer } from "@/components/audio-player/audio-player";
import { Button } from "@/components/ui/button";
import {
  ViewerShell,
  viewerButtonClass,
} from "@/components/viewer/viewer-shell";
import { filesContentUrl } from "@/lib/queries/files";
import { cn } from "@/lib/utils";
import { driveOpenUrl, isGoogleDoc, previewKind } from "./file-utils";
import type { EntryActions } from "./item-menu";

/** Drive file preview: image, video, audio and PDF inline, anything else downloads. */
export function FileViewer({
  bandId,
  entries,
  index,
  actions,
  onIndexChange,
  onDownload,
  onClose,
}: {
  bandId: string;
  /** The files that swiping and the arrows step through. */
  entries: FileEntry[];
  index: number;
  /** Fills the actions menu; omitted where the host has no handlers for it. */
  actions?: EntryActions;
  onIndexChange: (index: number) => void;
  /** Starts the download; the host owns the missing-file feedback. */
  onDownload: (entry: FileEntry) => void;
  onClose: () => void;
}) {
  const escapeRef = useRef<(() => boolean) | null>(null);
  const entry = entries[index]!;
  const kind = previewKind(entry);
  const src = filesContentUrl(bandId, entry.id);
  const canDownload = !isGoogleDoc(entry);
  const download = () => onDownload(entry);

  return (
    <ViewerShell
      label={entry.name}
      testId="file-viewer"
      // The audio player draws drawers and edge fades over its own surface, so its background is solid.
      className={kind === "audio" ? "bg-neutral-950" : "bg-black/90"}
      headerClassName="pt-safe px-3"
      closeSide="end"
      title={
        <p className="min-w-0 flex-1 truncate py-3 text-sm font-medium">
          {entry.name}
        </p>
      }
      tools={
        <>
          <Button
            asChild
            variant="ghost"
            size="icon"
            className={viewerButtonClass}
          >
            <a
              href={driveOpenUrl(entry)}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Open in Drive"
              data-testid="viewer-drive-link"
            >
              <ExternalLink />
            </a>
          </Button>
          {canDownload ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Download"
              onClick={download}
              className={viewerButtonClass}
            >
              <Download />
            </Button>
          ) : null}
        </>
      }
      actions={
        actions
          ? {
              onRename: () => actions.onRename(entry),
              onLinkSongs: () => actions.onLinkSongs(entry),
              onTrash: () => actions.onTrash(entry),
            }
          : undefined
      }
      // A Google document cannot be shown from a link, so it has none to copy.
      copyLink={canDownload}
      bodyClassName={cn(
        "p-3 pb-safe",
        // The player fills the body, so the arrow buttons get gutters beside it.
        kind === "audio"
          ? cn("flex-col", entries.length > 1 && "md:px-14")
          : "items-center justify-center",
      )}
      nav={{
        index,
        count: entries.length,
        onIndexChange,
        arrowKeys: kind !== "audio",
      }}
      onEscape={() => escapeRef.current?.() ?? false}
      onClose={onClose}
    >
      {kind === "image" ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={entry.id}
          data-testid="viewer-image"
          src={src}
          alt={entry.name}
          className="max-h-full max-w-full object-contain [image-orientation:from-image]"
        />
      ) : kind === "video" ? (
        <video
          key={entry.id}
          data-testid="viewer-video"
          src={src}
          controls
          playsInline
          crossOrigin="use-credentials"
          className="max-h-full max-w-full"
        />
      ) : kind === "audio" ? (
        <AudioPlayer
          key={entry.id}
          bandId={bandId}
          entry={entry}
          escapeRef={escapeRef}
        />
      ) : kind === "pdf" ? (
        <iframe
          key={entry.id}
          data-testid="viewer-pdf"
          title={entry.name}
          src={src}
          className="size-full rounded-lg bg-white"
        />
      ) : (
        <div className="flex flex-col items-center gap-3 text-center">
          <FileQuestion className="size-12 opacity-70" />
          <p className="text-sm">
            {canDownload
              ? "No preview for this file type."
              : "This Google document opens in Google Drive."}
          </p>
          {canDownload ? (
            <Button variant="secondary" onClick={download}>
              <Download /> Download
            </Button>
          ) : (
            <Button asChild variant="secondary">
              <a
                href={driveOpenUrl(entry)}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="viewer-open-drive"
                onClick={onClose}
              >
                <ExternalLink /> Open in Google Drive
              </a>
            </Button>
          )}
        </div>
      )}
    </ViewerShell>
  );
}
