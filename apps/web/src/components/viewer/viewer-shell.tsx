"use client";

import {
  ChevronLeft,
  ChevronRight,
  Link2,
  MoreVertical,
  Music2,
  Pencil,
  Trash2,
  X,
} from "lucide-react";
import { FocusScope } from "radix-ui/internal";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { Toast } from "@/components/files/files-toast";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { inFeedbackWindow } from "@/lib/feedback-window";
import { cn } from "@/lib/utils";
import { onVideoControls, swipeStep, type Point } from "./swipe";

/** Menu entries beyond Copy link; an omitted handler leaves its entry out. */
export interface ViewerActions {
  onRename?: () => void;
  /** Set when `onRename` edits inside the viewer, so it runs after the menu closes. */
  renameInline?: boolean;
  onLinkSongs?: () => void;
  linkSongsLabel?: string;
  onTrash?: () => void;
}

export interface ViewerNav {
  index: number;
  count: number;
  onIndexChange: (index: number) => void;
  /** Turned off where the content owns the arrow keys; the arrow buttons stay. */
  arrowKeys?: boolean;
}

export const viewerButtonClass =
  "text-white hover:bg-white/15 hover:text-white";

// Layers that can open over the viewer. Right sheets always sit beneath it.
const LAYERS =
  '[role="menu"], [role="listbox"], [role="alertdialog"], [role="dialog"][data-state="open"]:not([data-right-sheet])';
// A touch starting on one of these belongs to the control, not to the swipe.
const NO_SWIPE =
  'button, a, input, textarea, select, [role="slider"], [role="dialog"], [data-no-swipe]';

/** True when a menu, dialog or drawer portaled after the viewer sits above it. */
function isCovered(root: Element): boolean {
  return Array.from(document.querySelectorAll(LAYERS)).some(
    (layer) =>
      !root.contains(layer) &&
      root.compareDocumentPosition(layer) & Node.DOCUMENT_POSITION_FOLLOWING,
  );
}

function ViewerMenu({
  actions = {},
  onCopyLink,
}: {
  actions?: ViewerActions;
  onCopyLink?: () => void;
}) {
  const rename = useRef(false);
  const { onRename, renameInline, onLinkSongs, onTrash } = actions;
  if (!onRename && !onCopyLink && !onLinkSongs && !onTrash) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label="More actions"
          data-testid="viewer-menu"
          className={viewerButtonClass}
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
          onRename?.();
        }}
      >
        {onRename ? (
          <DropdownMenuItem
            onSelect={() => {
              if (renameInline) rename.current = true;
              else onRename();
            }}
          >
            <Pencil /> Rename
          </DropdownMenuItem>
        ) : null}
        {onCopyLink ? (
          <DropdownMenuItem onSelect={onCopyLink}>
            <Link2 /> Copy link
          </DropdownMenuItem>
        ) : null}
        {onLinkSongs ? (
          <DropdownMenuItem onSelect={onLinkSongs}>
            <Music2 /> {actions.linkSongsLabel ?? "Link to songs"}
          </DropdownMenuItem>
        ) : null}
        {onTrash ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={onTrash}>
              <Trash2 /> Move to trash
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Full-screen frame shared by the file viewers: focus trap and return, Escape
 * for the topmost layer only, swipe and arrow stepping, and the actions menu.
 */
export function ViewerShell({
  label,
  testId,
  className,
  headerClassName,
  closeSide,
  title,
  tools,
  actions,
  copyLink = true,
  bodyClassName,
  footer,
  nav,
  onEscape,
  onClose,
  children,
}: {
  label: string;
  testId: string;
  className: string;
  headerClassName: string;
  closeSide: "start" | "end";
  title: ReactNode;
  /** Toolbar buttons shown before the actions menu. */
  tools?: ReactNode;
  actions?: ViewerActions;
  /** The address bar names the open file, so Copy link copies it. */
  copyLink?: boolean;
  bodyClassName: string;
  footer?: ReactNode;
  nav?: ViewerNav;
  /** Closes a layer inside the content; returns false when none was open. */
  onEscape?: () => boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  const touch = useRef<Point | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  // Next keeps a left route mounted but hidden and without effects; such a copy
  // of a host must not put a second viewer in the DOM.
  const [live, setLive] = useState(false);
  useLayoutEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setLive(true);
    return () => setLive(false);
  }, []);
  const arrowKeys = nav?.arrowKeys ?? true;

  const step = (delta: number) => {
    if (!nav || delta === 0) return;
    const next = nav.index + delta;
    if (next >= 0 && next < nav.count) nav.onIndexChange(next);
  };

  useEffect(() => {
    // Window capture runs before the Escape listeners of sheets and drawers beneath.
    const onEscapeKey = (e: KeyboardEvent) => {
      const el = root.current;
      if (e.key !== "Escape" || !el) return;
      const target = e.target instanceof Element ? e.target : null;
      if (target?.closest('[data-owns-escape], [role="listbox"]')) return;
      if (inFeedbackWindow(e.target) || isCovered(el)) return;
      e.stopImmediatePropagation();
      if (!onEscape?.()) onClose();
    };
    const onArrowKey = (e: KeyboardEvent) => {
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
      const el = root.current;
      if (!arrowKeys || !el || e.defaultPrevented) return;
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (
        e.target instanceof Element &&
        e.target.closest("input, textarea, select, video")
      )
        return;
      if (inFeedbackWindow(e.target) || isCovered(el)) return;
      step(e.key === "ArrowLeft" ? -1 : 1);
    };
    window.addEventListener("keydown", onEscapeKey, true);
    document.addEventListener("keydown", onArrowKey);
    return () => {
      window.removeEventListener("keydown", onEscapeKey, true);
      document.removeEventListener("keydown", onArrowKey);
    };
  });

  const copy = () => {
    const done = navigator.clipboard?.writeText(window.location.href);
    if (!done) return setToast("Could not copy the link.");
    done.then(
      () => setToast("Link copied"),
      () => setToast("Could not copy the link."),
    );
  };

  const close = (
    <Button
      variant="ghost"
      size="icon"
      aria-label="Close viewer"
      onClick={onClose}
      className={viewerButtonClass}
    >
      <X />
    </Button>
  );
  const arrowClass =
    "absolute inset-y-0 my-auto hidden bg-black/40 text-white hover:bg-white/20 hover:text-white md:flex";

  if (!live) return null;

  return createPortal(
    <FocusScope.Root
      asChild
      trapped
      loop
      onMountAutoFocus={(e) => {
        e.preventDefault();
        root.current?.focus({ preventScroll: true });
      }}
    >
      <div
        ref={root}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        data-testid={testId}
        data-viewer=""
        className={cn(
          "fixed inset-0 z-50 flex flex-col text-white outline-none",
          className,
        )}
      >
        <div className={cn("flex items-center gap-2", headerClassName)}>
          {closeSide === "start" ? close : null}
          {title}
          {tools}
          <ViewerMenu
            actions={actions}
            onCopyLink={copyLink ? copy : undefined}
          />
          {closeSide === "end" ? close : null}
        </div>
        <div
          data-testid="viewer-body"
          className={cn("relative flex min-h-0 flex-1", bodyClassName)}
          onTouchStart={(e) => {
            const t = e.touches[0];
            const target = e.target as Element;
            const control = target.closest(NO_SWIPE);
            // A second finger is a pinch, and a control keeps its own drag.
            touch.current =
              t &&
              e.touches.length === 1 &&
              e.currentTarget.contains(target) &&
              !(control && e.currentTarget.contains(control)) &&
              !onVideoControls(target, t.clientY)
                ? { x: t.clientX, y: t.clientY }
                : null;
          }}
          onTouchCancel={() => {
            touch.current = null;
          }}
          onTouchEnd={(e) => {
            const t = e.changedTouches[0];
            const start = touch.current;
            touch.current = null;
            if (t && start)
              step(swipeStep(start, { x: t.clientX, y: t.clientY }));
          }}
        >
          {children}
          {nav && nav.index > 0 ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous item"
              data-testid="viewer-prev"
              onClick={() => step(-1)}
              className={cn(arrowClass, "left-2")}
            >
              <ChevronLeft />
            </Button>
          ) : null}
          {nav && nav.index < nav.count - 1 ? (
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next item"
              data-testid="viewer-next"
              onClick={() => step(1)}
              className={cn(arrowClass, "right-2")}
            >
              <ChevronRight />
            </Button>
          ) : null}
        </div>
        {footer}
        {toast ? <Toast text={toast} onDismiss={() => setToast(null)} /> : null}
      </div>
    </FocusScope.Root>,
    document.body,
  );
}
