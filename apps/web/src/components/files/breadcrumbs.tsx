"use client";

import { ChevronRight, MoreHorizontal } from "lucide-react";
import Link from "next/link";
import { Fragment } from "react";
import type { FilesBreadcrumb } from "@greenroom/shared";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { folderPath } from "@/lib/files-path";
import { cn } from "@/lib/utils";
import { useCrumbDrop } from "./files-dnd";

const hrefFor = (crumbs: FilesBreadcrumb[], i: number) =>
  i === 0 ? "/files" : folderPath(crumbs[i]!.id, crumbs[i]!.name);
export const crumbLabel = (c: FilesBreadcrumb, i: number) =>
  i === 0 ? "Files" : c.name;

/** Drop targets are plain folders above the current one; the gigs folder and everything under it is protected. */
const droppableAt = (crumbs: FilesBreadcrumb[], i: number) =>
  i < crumbs.length - 1 && !crumbs.slice(0, i + 1).some((c) => c.isGigsRoot);

/** Link to an ancestor folder that highlights while an item is dragged over it. */
function CrumbLink({
  crumb,
  index,
  href,
  droppable,
}: {
  crumb: FilesBreadcrumb;
  index: number;
  href: string;
  droppable: boolean;
}) {
  const { setNode, over } = useCrumbDrop(crumb.id, !droppable);
  return (
    <Link
      ref={setNode}
      href={href}
      data-move-over={over || undefined}
      className={cn(
        "flex min-h-11 min-w-0 items-center rounded-lg px-2 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
        over && "bg-primary/15 text-foreground ring-2 ring-primary",
      )}
    >
      <span className="truncate">{crumbLabel(crumb, index)}</span>
    </Link>
  );
}

function Chevron() {
  return (
    <ChevronRight
      aria-hidden
      className="mx-0.5 size-4 shrink-0 text-muted-foreground"
    />
  );
}

/** Clickable path; on phones folders between the root and the parent collapse into an overflow menu. */
export function Breadcrumbs({ crumbs }: { crumbs: FilesBreadcrumb[] }) {
  const last = crumbs.length - 1;
  // Phones show Files, the menu, the parent and the current folder; crumbs 1..last-2 hide.
  const collapsible = last >= 3;
  return (
    <nav aria-label="Breadcrumb" data-testid="files-breadcrumbs">
      <ol className="flex min-w-0 items-center text-sm">
        {crumbs.map((c, i) => {
          const hidden = collapsible && i > 0 && i < last - 1;
          const isLast = i === last;
          return (
            <Fragment key={c.id}>
              {collapsible && i === 1 ? (
                <li className="flex shrink-0 items-center md:hidden">
                  <Chevron />
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Show hidden folders"
                        className="text-muted-foreground"
                      >
                        <MoreHorizontal />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="start">
                      {crumbs.slice(1, last - 1).map((m, j) => (
                        <DropdownMenuItem key={m.id} asChild>
                          <Link href={hrefFor(crumbs, j + 1)}>{m.name}</Link>
                        </DropdownMenuItem>
                      ))}
                    </DropdownMenuContent>
                  </DropdownMenu>
                </li>
              ) : null}
              <li
                className={cn(
                  "flex min-w-0 items-center",
                  i === 0 && "shrink-0",
                  hidden && "hidden md:flex",
                )}
              >
                {i > 0 ? <Chevron /> : null}
                {isLast ? (
                  <span
                    aria-current="page"
                    className="flex min-h-11 min-w-0 items-center px-2 font-semibold"
                  >
                    <span className="truncate">{crumbLabel(c, i)}</span>
                  </span>
                ) : (
                  <CrumbLink
                    crumb={c}
                    index={i}
                    href={hrefFor(crumbs, i)}
                    droppable={droppableAt(crumbs, i)}
                  />
                )}
              </li>
            </Fragment>
          );
        })}
      </ol>
    </nav>
  );
}
