"use client";

import {
  Download,
  ExternalLink,
  Link2,
  MoreVertical,
  Music2,
  Pencil,
  Trash2,
} from "lucide-react";
import { useRef } from "react";
import type { MediaItem } from "@greenroom/shared";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

export interface MediaItemActions {
  onOpen: (item: MediaItem) => void;
  onRename: (item: MediaItem) => void;
  onDownload: (item: MediaItem) => void;
  onCopyLink: (item: MediaItem) => void;
  onLinkSong: (item: MediaItem) => void;
  onTrash: (item: MediaItem) => void;
}

/** Kebab menu for one gig media item; also opened by right-click through `open`. */
export function MediaItemMenu({
  item,
  open,
  onOpenChange,
  actions,
  compact,
}: {
  item: MediaItem;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  actions: MediaItemActions;
  compact?: boolean;
}) {
  // Rename edits inline, so it runs once the menu has returned focus.
  const rename = useRef(false);
  // A file gone from Drive has nothing to download or link to.
  const present = !item.missing;
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size={compact ? "icon-sm" : "icon"}
          aria-label={`Actions for ${item.name}`}
          data-testid="media-item-menu"
          className="shrink-0 text-muted-foreground"
        >
          <MoreVertical />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="min-w-52"
        onCloseAutoFocus={(e) => {
          if (!rename.current) return;
          rename.current = false;
          e.preventDefault();
          actions.onRename(item);
        }}
      >
        <DropdownMenuItem onSelect={() => actions.onOpen(item)}>
          <ExternalLink /> Open
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() => {
            rename.current = true;
          }}
        >
          <Pencil /> Rename
        </DropdownMenuItem>
        {present ? (
          <DropdownMenuItem onSelect={() => actions.onDownload(item)}>
            <Download /> Download
          </DropdownMenuItem>
        ) : null}
        {present ? (
          <DropdownMenuItem onSelect={() => actions.onCopyLink(item)}>
            <Link2 /> Copy link
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem onSelect={() => actions.onLinkSong(item)}>
          <Music2 /> Link to song
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant="destructive"
          onSelect={() => actions.onTrash(item)}
        >
          <Trash2 /> Move to trash
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
