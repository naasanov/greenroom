"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn } from "@/lib/utils";

const EDGE_TOLERANCE_PX = 1;

function EdgeHint({
  side,
  onClick,
}: {
  side: "left" | "right";
  onClick(): void;
}) {
  const left = side === "left";
  const Icon = left ? ChevronLeft : ChevronRight;
  return (
    <div
      className={cn(
        "pointer-events-none absolute inset-y-0 flex w-12 items-center from-neutral-950 to-transparent",
        left
          ? "left-0 justify-start bg-gradient-to-r"
          : "right-0 justify-end bg-gradient-to-l",
      )}
    >
      <button
        type="button"
        data-testid={left ? "chip-row-left" : "chip-row-right"}
        aria-label={left ? "Scroll chips left" : "Scroll chips right"}
        onClick={onClick}
        className="pointer-events-auto inline-flex size-7 items-center justify-center rounded-full bg-white/20 text-white outline-none hover:bg-white/30 focus-visible:ring-2 focus-visible:ring-white/60"
      >
        <Icon className="size-4" aria-hidden />
      </button>
    </div>
  );
}

/** One non-wrapping, horizontally scrollable row of chips with fading edge hints. */
export function ChipRow({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  const measure = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    const left = el.scrollLeft > EDGE_TOLERANCE_PX;
    const right =
      el.scrollLeft + el.clientWidth < el.scrollWidth - EDGE_TOLERANCE_PX;
    setEdges((prev) =>
      prev.left === left && prev.right === right ? prev : { left, right },
    );
  }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [measure]);

  const scrollBy = (dir: 1 | -1) => {
    const el = ref.current;
    if (el)
      el.scrollBy({ left: dir * el.clientWidth * 0.7, behavior: "smooth" });
  };

  return (
    <div data-no-swipe className="relative">
      <div
        ref={ref}
        onScroll={measure}
        className="flex items-center gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden [&>*]:shrink-0"
      >
        {children}
      </div>
      {edges.left ? (
        <EdgeHint side="left" onClick={() => scrollBy(-1)} />
      ) : null}
      {edges.right ? (
        <EdgeHint side="right" onClick={() => scrollBy(1)} />
      ) : null}
    </div>
  );
}
