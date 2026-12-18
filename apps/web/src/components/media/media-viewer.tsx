"use client";

import { Download, FileQuestion, Music2, Share2 } from "lucide-react";
import { useState } from "react";
import type { MediaItem } from "@greenroom/shared";
import { isHeicFile } from "@/components/files/file-utils";
import { Button } from "@/components/ui/button";
import {
  ViewerShell,
  viewerButtonClass,
} from "@/components/viewer/viewer-shell";
import { claimEscape, ownsEscapeProps } from "@/lib/overlay-layers";
import { useSingleFlight } from "@/lib/use-single-flight";
import { downloadUrl, shareItems, useShareSheet } from "./media-download";
import { MediaThumb, isVideo } from "./media-tile";

/** Shown for an image the browser cannot display (an unconverted HEIC, or a file that failed to load). */
function DownloadCard({ item }: { item: MediaItem }) {
  return (
    <div
      data-testid="viewer-download-card"
      className="flex flex-col items-center gap-3 text-center"
    >
      <FileQuestion className="size-12 opacity-70" />
      <p className="text-sm">No preview for this image.</p>
      <Button asChild variant="secondary">
        <a
          data-testid="viewer-open-download"
          href={downloadUrl(item)}
          download={item.name}
        >
          <Download /> Open / Download
        </a>
      </Button>
    </div>
  );
}

function Content({ item }: { item: MediaItem }) {
  const [broken, setBroken] = useState(false);
  if (item.missing) {
    return (
      <div className="size-48 overflow-hidden rounded-2xl">
        <MediaThumb item={item} />
      </div>
    );
  }
  if (isVideo(item)) {
    return (
      <video
        key={item.id}
        data-testid="viewer-video"
        src={item.contentUrl}
        poster={item.thumbnailUrl ?? undefined}
        controls
        playsInline
        crossOrigin="use-credentials"
        className="max-h-full max-w-full"
      />
    );
  }
  if (isHeicFile(item.mimeType, item.name) || (broken && !item.thumbnailUrl)) {
    return <DownloadCard item={item} />;
  }
  if (broken && item.thumbnailUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        data-testid="viewer-image"
        src={item.thumbnailUrl}
        alt={item.name}
        className="max-h-full max-w-full object-contain [image-orientation:from-image]"
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      key={item.id}
      data-testid="viewer-image"
      src={item.contentUrl}
      alt={item.name}
      onError={() => setBroken(true)}
      className="max-h-full max-w-full object-contain [image-orientation:from-image]"
    />
  );
}

/** Gig media preview over the gallery or the song sheet. */
export function MediaViewer({
  items,
  index,
  songTitle,
  onIndexChange,
  onClose,
  onLinkSong,
  onClearSong,
  onRename,
  onTrash,
}: {
  items: MediaItem[];
  index: number;
  songTitle: (item: MediaItem) => string | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  /** Omit both to show the linked song read-only (no change or clear buttons). */
  onLinkSong?: (item: MediaItem) => void;
  onClearSong?: (item: MediaItem) => void;
  /** Makes the name at the top click-to-rename and adds Rename to the menu. */
  onRename?: (item: MediaItem, name: string) => void;
  onTrash?: (item: MediaItem) => void;
}) {
  const item = items[index]!;
  const [editing, setEditing] = useState(false);
  const canShare = useShareSheet("files");
  const share = useSingleFlight(shareItems);
  const song = songTitle(item);

  return (
    <ViewerShell
      label="Media viewer"
      testId="media-viewer"
      className="bg-black"
      headerClassName="px-2 pt-[max(0.5rem,env(safe-area-inset-top))]"
      closeSide="start"
      title={
        <div className="min-w-0 flex-1">
          {editing && onRename ? (
            <input
              key={item.id}
              autoFocus
              aria-label="Item name"
              data-testid="viewer-name-input"
              {...ownsEscapeProps}
              defaultValue={item.name}
              onFocus={(e) => e.currentTarget.select()}
              onBlur={(e) => {
                const next = e.currentTarget.value.trim();
                setEditing(false);
                if (next && next !== item.name) onRename(item, next);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
                if (claimEscape(e)) {
                  e.currentTarget.value = item.name;
                  e.currentTarget.blur();
                }
              }}
              className="h-9 w-full min-w-0 rounded-md bg-white/15 px-1 text-base font-medium text-white outline-none focus-visible:ring-2 focus-visible:ring-white/70 focus-visible:ring-inset md:text-sm"
            />
          ) : onRename ? (
            <button
              type="button"
              data-testid="viewer-name"
              onClick={() => setEditing(true)}
              className="block min-h-9 w-full truncate rounded-md px-1 text-left text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-white/70"
            >
              {item.name}
            </button>
          ) : (
            <p
              data-testid="viewer-name"
              className="truncate text-sm font-medium"
            >
              {item.name}
            </p>
          )}
          <p
            data-testid="viewer-position"
            className="text-xs text-white/60 tabular-nums"
          >
            {index + 1} of {items.length}
          </p>
        </div>
      }
      tools={
        <>
          {canShare && !item.missing ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Share"
              disabled={share.pending}
              data-testid="viewer-share"
              onClick={() => void share.run([item])}
              className={viewerButtonClass}
            >
              <Share2 />
            </Button>
          ) : null}
          {!item.missing ? (
            <Button
              asChild
              variant="ghost"
              size="icon"
              className={viewerButtonClass}
            >
              <a
                aria-label="Download"
                data-testid="viewer-download"
                href={downloadUrl(item)}
                download={item.name}
              >
                <Download />
              </a>
            </Button>
          ) : null}
        </>
      }
      actions={{
        onRename: onRename ? () => setEditing(true) : undefined,
        renameInline: true,
        onLinkSongs: onLinkSong ? () => onLinkSong(item) : undefined,
        linkSongsLabel: "Link to song",
        onTrash: onTrash ? () => onTrash(item) : undefined,
      }}
      bodyClassName="items-center justify-center p-2"
      nav={{ index, count: items.length, onIndexChange }}
      onClose={onClose}
      footer={
        <div className="flex items-center justify-center gap-2 px-3 pt-2 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {song ? (
            <>
              <span
                data-testid="viewer-song"
                className="flex min-w-0 items-center gap-1.5 text-sm"
              >
                <Music2 className="size-4 shrink-0" />
                <span className="truncate">{song}</span>
              </span>
              {onLinkSong ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onLinkSong(item)}
                >
                  Change song
                </Button>
              ) : null}
              {onClearSong ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => onClearSong(item)}
                >
                  Clear song
                </Button>
              ) : null}
            </>
          ) : onLinkSong ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={() => onLinkSong(item)}
            >
              <Music2 /> Link to song
            </Button>
          ) : null}
        </div>
      }
    >
      <Content key={item.id} item={item} />
    </ViewerShell>
  );
}
