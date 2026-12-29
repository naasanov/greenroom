"use client";

import { Music2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useDndContext } from "@dnd-kit/core";
import { Popover } from "radix-ui";
import type { FileEntry } from "@greenroom/shared";

const CLOSE_DELAY_MS = 120;

/**
 * Music-note icon shown inline with a linked file's title. A mouse hover opens a popover
 * naming the linked songs; a tap or key press toggles it, which is the touch path.
 */
export function SongLinkMark({ entry }: { entry: FileEntry }) {
  const links = entry.songLinks;
  const [open, setOpen] = useState(false);
  const mouse = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragging = useDndContext().active !== null;
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  if (links.length === 0) return null;

  const cancel = () => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
  };
  const hoverOpen = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse" || dragging) return;
    mouse.current = true;
    cancel();
    setOpen(true);
  };
  const hoverClose = (e: React.PointerEvent) => {
    if (e.pointerType !== "mouse") return;
    cancel();
    timer.current = setTimeout(() => setOpen(false), CLOSE_DELAY_MS);
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          data-testid="file-song-link"
          data-no-longpress
          aria-label={`Linked to ${links.map((l) => l.title).join(", ")}`}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
          onPointerDown={(e) => {
            mouse.current = e.pointerType === "mouse";
          }}
          onKeyDown={() => {
            mouse.current = false;
          }}
          onClick={(e) => {
            // A mouse click lands on a popover that hover already opened; keep it open.
            if (mouse.current && open) e.preventDefault();
            mouse.current = false;
          }}
          className="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-primary outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <Music2 className="size-3.5" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          data-testid="file-song-popover"
          aria-label="Linked songs"
          onMouseDown={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
          side="top"
          align="start"
          sideOffset={4}
          onOpenAutoFocus={(e) => e.preventDefault()}
          onPointerEnter={hoverOpen}
          onPointerLeave={hoverClose}
          className="z-[70] max-w-64 rounded-2xl bg-popover px-3 py-2 text-sm text-popover-foreground shadow-lift ring-1 ring-foreground/10"
        >
          <p className="text-xs text-muted-foreground">Linked song</p>
          <ul className="mt-0.5">
            {links.map((l) => (
              <li key={l.songId} className="truncate font-medium">
                {l.title}
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
