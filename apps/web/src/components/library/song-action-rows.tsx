import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** The tap target of a row: it fills the row, and a menu button sits beside it. */
export const rowTarget =
  "flex min-w-0 flex-1 cursor-pointer items-center gap-2 px-3 py-2 text-left text-sm font-medium outline-none select-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset active:bg-foreground/10 [&>svg]:size-4 [&>svg]:shrink-0";

export const rowMenuButton = "mr-3 self-center";

/** One card of rows; it disappears when every row is unavailable. */
export function ActionCard({ children }: { children: ReactNode }) {
  return (
    <div
      data-testid="song-actions"
      className="divide-y overflow-hidden rounded-xl border bg-card empty:hidden [&>:first-child_[data-row-target]]:rounded-tl-[calc(var(--radius-xl)-1px)] [&>:last-child_[data-row-target]]:rounded-bl-[calc(var(--radius-xl)-1px)]"
    >
      {children}
    </div>
  );
}

export function ActionRow({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      data-row
      className={cn(
        "flex min-h-13 items-stretch transition-colors motion-reduce:transition-none [@media(hover:hover)]:has-[[data-row-target]:hover]:bg-muted/60",
        className,
      )}
    >
      {children}
    </div>
  );
}

// Holds a row's height while it loads, so the rows below do not move.
// Wrapped like a real row, so the card's hairline adds to both alike.
export function RowPlaceholder() {
  return (
    <div data-testid="song-row-pending" aria-hidden="true">
      <div className="flex min-h-13 items-center gap-2 px-3">
        <div className="size-4 animate-pulse rounded bg-muted" />
        <div className="h-3.5 w-24 animate-pulse rounded bg-muted" />
      </div>
    </div>
  );
}
