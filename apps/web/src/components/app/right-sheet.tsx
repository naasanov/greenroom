"use client";

import { ChevronDown, ChevronUp, Pencil, X } from "lucide-react";
import {
  useEffect,
  type ComponentProps,
  type ReactNode,
  type Ref,
} from "react";
import { Button } from "@/components/ui/button";
import { handlesEscape, rightSheetLayerProps } from "@/lib/overlay-layers";
import { cn } from "@/lib/utils";

/**
 * Detail sheet that comes in from the right. Full-screen on mobile; on desktop
 * a non-modal panel, so other items stay clickable while it is open.
 */
export function RightSheet({
  open,
  onOpenChange,
  title,
  subtitle,
  titleHidden = false,
  onPrevious,
  onNext,
  canPrevious = true,
  canNext = true,
  editable,
  editing = false,
  onEditingChange,
  headerSlot,
  headerActions,
  placement = "fixed",
  testId = "right-sheet",
  closeOnEscape = true,
  asideProps,
  bodyRef,
  bodyClassName,
  children,
  footer,
  className,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  subtitle?: string;
  /** Fades the visible title out, for a body that shows it large; it stays readable. */
  titleHidden?: boolean;
  /** Provide either to show the up/down navigation arrows. */
  onPrevious?: () => void;
  onNext?: () => void;
  canPrevious?: boolean;
  canNext?: boolean;
  /** Shows the Edit button top-right. */
  editable?: boolean;
  editing?: boolean;
  onEditingChange?: (editing: boolean) => void;
  /** Replaces the Edit button area entirely (e.g. a Save button). */
  headerSlot?: ReactNode;
  /** Extra icon buttons shown before the Edit button / header slot. */
  headerActions?: ReactNode;
  placement?: "fixed" | "contained";
  /** Test id of the panel, for pages that can show two sheets at once. */
  testId?: string;
  /** Closes on any Escape press; callers that scope Escape themselves turn this off. */
  closeOnEscape?: boolean;
  /** Extra attributes and handlers for the aside element. */
  asideProps?: ComponentProps<"aside">;
  /** The scrolling body element, for callers that control scroll position. */
  bodyRef?: Ref<HTMLDivElement>;
  bodyClassName?: string;
  children?: ReactNode;
  footer?: ReactNode;
  className?: string;
}) {
  useEffect(() => {
    if (!open || !closeOnEscape) return;
    const onKey = (e: KeyboardEvent) => {
      if (handlesEscape("right-sheet", e)) onOpenChange(false);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, closeOnEscape, onOpenChange]);

  const hasNav = onPrevious || onNext;

  return (
    <aside
      {...asideProps}
      role="dialog"
      aria-label={title}
      aria-hidden={!open}
      inert={!open}
      data-state={open ? "open" : "closed"}
      {...rightSheetLayerProps}
      data-testid={testId}
      className={cn(
        placement === "fixed"
          ? "fixed md:top-[calc(env(safe-area-inset-top)+3.5rem+1px)]"
          : "absolute",
        "inset-y-0 right-0 z-40 flex w-full flex-col overflow-hidden bg-card shadow-lift transition-[translate,visibility] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none md:w-[26rem] md:rounded-l-3xl md:border-l",
        // Visibility transitions only on close: a hidden element refuses focus().
        open
          ? "visible translate-x-0 transition-[translate]"
          : "invisible translate-x-full",
        className,
      )}
    >
      {/* Top padding is max(0.75rem, safe-area inset); pt-safe alone would zero it. */}
      <header className="flex shrink-0 items-center gap-1 border-b px-2 pt-[max(0.75rem,env(safe-area-inset-top))] pb-2">
        <Button
          variant="ghost"
          size="icon"
          aria-label="Close"
          onClick={() => onOpenChange(false)}
        >
          <X />
        </Button>
        <div
          data-testid="sheet-title"
          data-hidden={titleHidden || undefined}
          className={cn(
            "min-w-0 flex-1 px-1 transition-opacity duration-200 motion-reduce:transition-none",
            titleHidden && "pointer-events-none opacity-0 select-none",
          )}
        >
          <h2 className="truncate text-base leading-tight font-semibold">
            {title}
          </h2>
          {subtitle ? (
            <p className="truncate text-xs text-muted-foreground">{subtitle}</p>
          ) : null}
        </div>
        {hasNav ? (
          <div className="flex items-center">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Previous"
              disabled={!canPrevious || !onPrevious}
              onClick={onPrevious}
            >
              <ChevronUp />
            </Button>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Next"
              disabled={!canNext || !onNext}
              onClick={onNext}
            >
              <ChevronDown />
            </Button>
          </div>
        ) : null}
        {headerActions}
        {headerSlot ??
          (editable ? (
            <Button
              variant={editing ? "secondary" : "ghost"}
              size="icon"
              aria-label={editing ? "Cancel" : "Edit"}
              onClick={() => onEditingChange?.(!editing)}
              className="shrink-0"
            >
              {editing ? <X /> : <Pencil />}
            </Button>
          ) : null)}
      </header>
      <div
        ref={bodyRef}
        data-testid="right-sheet-body"
        className={cn(
          "min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-5",
          bodyClassName,
        )}
      >
        {children}
      </div>
      {footer ? (
        <div className="border-t px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {footer}
        </div>
      ) : (
        <div className="pb-safe" />
      )}
    </aside>
  );
}
