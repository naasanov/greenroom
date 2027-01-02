"use client";

import { parseGigId } from "@/lib/gig-path";
import {
  ExternalLink,
  GripVertical,
  Link2,
  Pencil,
  Plus,
  Upload,
  X,
} from "lucide-react";
import { usePathname, useSearchParams } from "next/navigation";
import { useCallback, useMemo, useState, type ReactNode } from "react";
import { SongCredit } from "@/components/library/song-credit";
import {
  EXPORT_PARAMS,
  ExportDialog,
  useExportReturn,
} from "@/components/library/export-dialog";
import { songArt } from "@/components/library/song-utils";
import { CollapsibleSection } from "@/components/events/collapsible-section";
import { Button } from "@/components/ui/button";
import { useCurrentBand } from "@/lib/current-band";
import { useMediaQuery } from "@/lib/use-media-query";
import { cn } from "@/lib/utils";
import { exportDateLabel, useGigForExport } from "@/lib/queries/spotify-export";
import { OpenReferencesDialog } from "./open-references-dialog";
import { PickTarget, TargetRow } from "./pick-dnd";
import {
  SongChordsLink,
  SongDuration,
  SongLine,
  gigDayLabel,
  setlistSummary,
  toSetlistSong,
} from "./song-row";
import type { SetlistBuilder } from "./use-setlist-builder";

export const SETLIST_TARGET = "setlist";

/** The open event, read from the drawer's URL (`/gigs/:id`, `/practices/:id?date=`). */
function useEventFromUrl(): {
  gigId: string | null;
  practiceDate: string | null;
} {
  const [, seg, id] = usePathname().split("/");
  const date = useSearchParams().get("date");
  return {
    gigId: seg === "gigs" && id ? parseGigId(id) : null,
    practiceDate: seg === "practices" ? date : null,
  };
}

/**
 * The editable setlist inside an event drawer: ordered rows with reorder
 * handles and remove buttons. The header's pencil opens the music library
 * drawer. Every change saves immediately through the builder's editor.
 */
export function SetlistSection({
  builder,
  caption,
  extra,
}: {
  builder: SetlistBuilder;
  /** Quiet line under the heading. */
  caption?: ReactNode;
  /** Trailing action below the list (e.g. remove the setlist). */
  extra?: ReactNode;
}) {
  const { setlist, editor, guarded, songs, revision } = builder;
  const items = setlist?.items;
  const linkedTo = setlist?.linkedTo;
  // A new array after a cancelled edit makes the list drop its dragged order.
  const ids = useMemo(() => {
    void revision;
    return items?.map((i) => i.songId) ?? [];
  }, [items, revision]);
  const setOrder = editor.setOrder;
  // The full summary copy only fits beside the heading from the sm breakpoint up.
  const wideSummary = useMediaQuery("(min-width: 640px)");

  const { currentBand } = useCurrentBand();
  const bandName = currentBand?.name ?? "Band";
  const { gigId, practiceDate } = useEventFromUrl();
  const gig = useGigForExport(builder.bandId, gigId);
  const pathname = usePathname();
  const search = useSearchParams();
  const [exporting, setExporting] = useState(false);
  const [referencesOpen, setReferencesOpen] = useState(false);
  const referenceSongs = useMemo(
    () => items?.map((i) => ({ id: i.songId, title: i.title })) ?? [],
    [items],
  );
  const exportBack = useExportReturn("setlist");
  const [exportSeen, setExportSeen] = useState(false);
  if (exportBack.resume && !exportSeen) {
    setExportSeen(true);
    setExporting(true);
  }
  const dateLabel = exportDateLabel(gigId ? gig.data?.date : practiceDate);
  const defaultName = gigId
    ? `${gig.data?.title ?? "Gig"} setlist${dateLabel ? ` (${dateLabel})` : ""}`
    : `${bandName} practice setlist${dateLabel ? ` (${dateLabel})` : ""}`;
  const returnTo = useMemo(() => {
    const next = new URLSearchParams(search);
    for (const k of EXPORT_PARAMS) next.delete(k);
    const qs = next.toString();
    return qs ? `${pathname}?${qs}` : pathname;
  }, [pathname, search]);

  const onChange = useCallback(
    (next: string[], change: { added?: string }) => {
      const added = change.added
        ? songs?.find((s) => s.id === change.added)
        : undefined;
      void guarded((to) =>
        setOrder(next, added ? [toSetlistSong(added)] : [], to),
      );
    },
    [songs, guarded, setOrder],
  );

  return (
    <CollapsibleSection
      testId="setlist-section"
      headingId="setlist-heading"
      title="Setlist"
      meta={
        setlist && setlist.songCount > 0 ? (
          <p
            data-testid="setlist-total"
            className="truncate text-sm text-muted-foreground tabular-nums"
          >
            {setlistSummary(
              setlist.songCount,
              setlist.totalDurationSeconds,
              setlist.unknownDurationCount,
              !wideSummary,
            )}
          </p>
        ) : null
      }
      actions={
        <>
          {setlist && setlist.songCount > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Open references"
              className="text-muted-foreground"
              onClick={() => setReferencesOpen(true)}
            >
              <ExternalLink />
            </Button>
          ) : null}
          {setlist && setlist.songCount > 0 && builder.setlistId ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Export to Spotify"
              className="text-muted-foreground"
              onClick={() => setExporting(true)}
            >
              <Upload />
            </Button>
          ) : null}
          <Button
            type="button"
            variant="ghost"
            size="icon-sm"
            aria-label="Edit setlist"
            className="text-muted-foreground"
            disabled={!builder.ready || builder.busy}
            aria-expanded={builder.libraryOpen}
            onClick={() => {
              editor.clearError();
              builder.setLibraryOpen(!builder.libraryOpen);
            }}
          >
            <Pencil />
          </Button>
        </>
      }
    >
      {caption ? (
        <p className="-mt-2 text-sm text-muted-foreground">{caption}</p>
      ) : null}
      {linkedTo ? (
        <p
          data-testid="setlist-linked"
          className="-mt-2 flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground"
        >
          <Link2 aria-hidden className="size-4 shrink-0" />
          <span className="truncate" title={linkedTo.gigTitle}>
            Linked to {linkedTo.gigTitle}
          </span>
          <span className="shrink-0">· {gigDayLabel(linkedTo.date)}</span>
        </p>
      ) : null}

      {!setlist && builder.setlistId ? (
        builder.loadError ? (
          <p role="alert" className="text-sm text-destructive">
            Could not load the setlist.
          </p>
        ) : (
          <div
            aria-busy="true"
            className="h-14 animate-pulse rounded-2xl bg-muted"
          />
        )
      ) : (
        <PickTarget
          targetId={SETLIST_TARGET}
          ids={ids}
          onChange={onChange}
          empty={
            <button
              type="button"
              data-testid="setlist-empty"
              disabled={!builder.ready || builder.busy}
              onClick={() => {
                editor.clearError();
                builder.setLibraryOpen(true);
              }}
              className="flex min-h-24 w-full items-center justify-center gap-2 rounded-2xl border border-dashed text-base font-medium text-muted-foreground transition-colors outline-none hover:bg-accent/50 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              <Plus className="size-5" /> Add songs
            </button>
          }
        >
          {(setlist?.items ?? []).map((item) => {
            const song = {
              title: item.title,
              artist: item.artist,
              durationSeconds: item.durationSeconds,
              imageUrl: songArt(item),
            };
            return (
              <TargetRow
                key={item.songId}
                itemId={item.songId}
                dimWhenDragging={false}
                overlay={
                  <div className="flex h-14 cursor-grabbing items-center gap-2 rounded-2xl border border-primary/40 bg-card pr-1 pl-0.5 shadow-lift">
                    <span className="flex h-full w-8 shrink-0 items-center justify-center text-muted-foreground/70">
                      <GripVertical className="size-5" />
                    </span>
                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                      <SongLine song={song} />
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      tabIndex={-1}
                      aria-hidden
                      className="pointer-events-none shrink-0 text-muted-foreground"
                    >
                      <X />
                    </Button>
                  </div>
                }
              >
                {({ handleProps, dragging }) => (
                  <div
                    data-testid="setlist-row"
                    className="flex h-full items-center gap-2 rounded-2xl border bg-card pr-1 pl-0.5 shadow-soft"
                  >
                    <button
                      type="button"
                      aria-label={`Reorder ${item.title}`}
                      {...handleProps}
                      className="flex h-full w-8 shrink-0 cursor-grab touch-none items-center justify-center rounded-xl text-muted-foreground/70 outline-none focus-visible:ring-3 focus-visible:ring-ring/50 active:cursor-grabbing"
                    >
                      <GripVertical className="size-5" />
                    </button>
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label={`View ${item.title}`}
                      data-testid="setlist-row-open"
                      data-song-select
                      onClick={() => {
                        // A drag-to-select over the name must not open the song.
                        if (window.getSelection()?.toString()) return;
                        builder.viewSong(item.songId);
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter" && e.key !== " ") return;
                        e.preventDefault();
                        builder.viewSong(item.songId);
                      }}
                      className={cn(
                        "flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-xl outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                        dragging && "opacity-30",
                      )}
                    >
                      <SongLine song={song} hideDuration />
                    </div>
                    <SongCredit song={item} />
                    <SongChordsLink
                      bandId={builder.bandId}
                      songId={item.songId}
                      title={item.title}
                    />
                    <SongDuration
                      seconds={song.durationSeconds}
                      onClick={() => builder.viewSong(item.songId)}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      aria-label={`Remove ${item.title}`}
                      className="shrink-0 text-muted-foreground"
                      disabled={builder.busy}
                      onClick={() =>
                        void guarded((to) => editor.remove(item.songId, to))
                      }
                    >
                      <X />
                    </Button>
                  </div>
                )}
              </TargetRow>
            );
          })}
        </PickTarget>
      )}

      {editor.error || builder.copyFailed ? (
        <p role="alert" className="text-sm text-destructive">
          Could not save that change. The setlist was reloaded.
        </p>
      ) : null}

      {extra ? <div className="flex flex-wrap gap-2">{extra}</div> : null}
      {referenceSongs.length > 0 ? (
        <OpenReferencesDialog
          bandId={builder.bandId}
          songs={referenceSongs}
          open={referencesOpen}
          onOpenChange={setReferencesOpen}
        />
      ) : null}
      {builder.setlistId ? (
        <ExportDialog
          bandId={builder.bandId}
          open={exporting}
          onOpenChange={(o) => {
            if (o) return;
            setExporting(false);
            exportBack.clear();
          }}
          target={{ kind: "setlist", setlistId: builder.setlistId }}
          defaultName={exportBack.resume?.name || defaultName}
          returnTo={returnTo}
          resume={exportBack.resume}
        />
      ) : null}
    </CollapsibleSection>
  );
}
