"use client";

import { X } from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type ReactNode,
} from "react";
import { RightSheet } from "@/components/app/right-sheet";
import { Button } from "@/components/ui/button";
import {
  feedbackWindowProps,
  useFeedbackWindowGuards,
} from "@/lib/feedback-window";
import { useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";

const TITLE = "Send feedback";
const TEST_ID = "feedback-sheet";
// Above drawers and dialogs (z-50) and alert dialogs and menus (z-70).
const LAYER = "z-[80] pointer-events-auto";
const DEFAULT_TOP = 72;
const DEFAULT_RIGHT = 16;

interface Pos {
  x: number;
  y: number;
}

/** Where the window was last put; survives closing within the page session. */
let saved: Pos | null = null;

function clamp(p: Pos, el: HTMLElement): Pos {
  return {
    x: Math.min(Math.max(0, p.x), Math.max(0, innerWidth - el.offsetWidth)),
    y: Math.min(Math.max(0, p.y), Math.max(0, innerHeight - el.offsetHeight)),
  };
}

/**
 * Draggable window on wide screens, the right-hand sheet on phones. Both float
 * above open drawers and dialogs and only close through `onOpenChange`.
 */
export function FeedbackFrame({
  open,
  onOpenChange,
  children,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const wide = useMediaQuery("(min-width: 768px)");
  useFeedbackWindowGuards(open, () => onOpenChange(false));
  if (!wide) {
    return (
      <RightSheet
        open={open}
        onOpenChange={onOpenChange}
        title={TITLE}
        testId={TEST_ID}
        closeOnEscape={false}
        asideProps={feedbackWindowProps}
        // Visibility transitions only on the way out: a hidden sheet refuses focus on open.
        className={cn(LAYER, open && "transition-[translate]")}
      >
        {children}
      </RightSheet>
    );
  }
  return open ? (
    <FloatingWindow onClose={() => onOpenChange(false)}>
      {children}
    </FloatingWindow>
  ) : null;
}

function FloatingWindow({
  onClose,
  children,
}: {
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{ id: number; dx: number; dy: number } | null>(null);
  const [pos, setPos] = useState<Pos>(saved ?? { x: 0, y: 0 });

  const place = useCallback((next: Pos) => {
    if (!ref.current) return;
    saved = clamp(next, ref.current);
    setPos(saved);
  }, []);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    place(
      saved ?? {
        x: innerWidth - el.offsetWidth - DEFAULT_RIGHT,
        y: DEFAULT_TOP,
      },
    );
  }, [place]);

  // Window resizes and content growth both re-fit the saved position.
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const fit = () => saved && place(saved);
    window.addEventListener("resize", fit);
    const observer = new ResizeObserver(fit);
    observer.observe(el);
    return () => {
      window.removeEventListener("resize", fit);
      observer.disconnect();
    };
  }, [place]);

  function onPointerDown(e: PointerEvent<HTMLElement>) {
    const el = ref.current;
    // A second pointer cancels the drag; presses on header controls never start one.
    if (drag.current) {
      drag.current = null;
      return;
    }
    if (!el || e.button !== 0) return;
    if ((e.target as Element).closest("button, a, input, select, textarea")) {
      return;
    }
    const r = el.getBoundingClientRect();
    drag.current = {
      id: e.pointerId,
      dx: e.clientX - r.left,
      dy: e.clientY - r.top,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onPointerMove(e: PointerEvent<HTMLElement>) {
    const d = drag.current;
    if (d?.id === e.pointerId)
      place({ x: e.clientX - d.dx, y: e.clientY - d.dy });
  }

  function endDrag(e: PointerEvent<HTMLElement>) {
    if (drag.current?.id === e.pointerId) drag.current = null;
  }

  return (
    <aside
      {...feedbackWindowProps}
      ref={ref}
      role="dialog"
      aria-label={TITLE}
      data-state="open"
      data-right-sheet=""
      data-testid={TEST_ID}
      style={{ left: pos.x, top: pos.y }}
      className={cn(
        "fixed flex max-h-[calc(100dvh-1rem)] w-[26rem] max-w-[calc(100vw-1rem)] flex-col overflow-hidden rounded-2xl border bg-card shadow-lift animate-in duration-150 fade-in-0",
        LAYER,
      )}
    >
      <header
        data-testid="feedback-drag-handle"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        className="flex shrink-0 cursor-grab touch-none items-center gap-1 border-b px-2 py-2 select-none active:cursor-grabbing"
      >
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close"
          onClick={onClose}
        >
          <X />
        </Button>
        <h2 className="min-w-0 flex-1 truncate px-1 text-base leading-tight font-semibold">
          {TITLE}
        </h2>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5">
        {children}
      </div>
    </aside>
  );
}
