"use client";

import { gigPath } from "@/lib/gig-path";
import { ExternalLink, Loader2, Pencil, Trash2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CreateGig, Gig } from "@greenroom/shared";
import { BottomDrawer } from "@/components/app/bottom-drawer";
import {
  ConfirmDialog,
  DiscardChangesDialog,
} from "@/components/app/confirm-dialogs";
import { EVENT_TYPES } from "@/components/app/event-types";
import { ShareButton } from "@/components/app/share-button";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Fact } from "@/components/events/facts";
import { eventDrawerClass } from "@/components/events/beside-sheet";
import { GigForm } from "@/components/events/gig-form";
import {
  dayLabel,
  loadInDayLabel,
  time12,
  timeRange,
} from "@/components/events/time";
import { CollapsibleSection } from "@/components/events/collapsible-section";
import { MediaSection } from "@/components/media/media-section";
import { UploadLinkButton } from "@/components/media/upload-link-dialog";
import { LineupAside } from "@/components/lineups/lineup-aside";
import {
  LineupMemberSheet,
  LineupSection,
} from "@/components/lineups/lineup-section";
import {
  useLineupBuilder,
  type LineupBuilder,
} from "@/components/lineups/use-lineup-builder";
import { PickDndProvider } from "@/components/setlists/pick-dnd";
import { SetlistAside } from "@/components/setlists/setlist-aside";
import { SetlistSection } from "@/components/setlists/setlist-section";
import {
  useSetlistBuilder,
  type SetlistBuilder,
} from "@/components/setlists/use-setlist-builder";
import { useDeleteGig, useUpdateGig } from "@/lib/queries/events";
import { useGigSetlist } from "@/lib/queries/setlists";

function mapsUrl(gig: Gig): string {
  const query = [gig.venueName, gig.address].filter(Boolean).join(" ");
  const place = gig.googlePlaceId
    ? `&query_place_id=${encodeURIComponent(gig.googlePlaceId)}`
    : "";
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}${place}`;
}

/**
 * Inline map icon at the end of the text it follows. The block svg makes the
 * anchor's baseline its bottom edge; the shift cancels the glyph's 1.33px inset.
 */
function MapsLink({ href }: { href: string }) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      aria-label="Open in Maps"
      className="inline-block align-baseline text-primary"
    >
      <ExternalLink className="block size-4 translate-y-[1.33px]" />
    </a>
  );
}

/** The last word and the icon share a nowrap span so the icon never sits alone on a line. */
function AddressWithLink({ address, href }: { address: string; href: string }) {
  const cut = address.trimEnd().lastIndexOf(" ") + 1;
  return (
    <>
      {address.slice(0, cut)}
      <span className="whitespace-nowrap">
        {address.slice(cut)} <MapsLink href={href} />
      </span>
    </>
  );
}

function GigDetails({
  bandId,
  gig,
  editing,
  onEdit,
  onSave,
  onCancel,
  onDirty,
  onTogglePublic,
  setlist,
  lineup,
}: {
  bandId: string;
  gig: Gig;
  editing: boolean;
  onEdit: () => void;
  onSave: (payload: CreateGig) => Promise<void>;
  onCancel: () => void;
  onDirty: (dirty: boolean) => void;
  onTogglePublic: (show: boolean) => void;
  setlist: SetlistBuilder;
  lineup: LineupBuilder;
}) {
  const hasContact = gig.contactName || gig.contactPhone || gig.contactEmail;
  const time = timeRange(gig);
  const loadInNote = loadInDayLabel(gig.date, gig.startTime, gig.loadInTime);
  return (
    <div className="flex flex-col gap-6">
      <CollapsibleSection
        testId="details-section"
        headingId="details-heading"
        title="Details"
        actions={
          editing ? null : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              aria-label="Edit details"
              className="text-muted-foreground"
              onClick={onEdit}
            >
              <Pencil />
            </Button>
          )
        }
      >
        {editing ? (
          <GigForm
            idPrefix="gig-edit"
            bandId={bandId}
            gig={gig}
            timeZone={gig.timeZone}
            submitLabel="Save changes"
            onSubmit={onSave}
            onCancel={onCancel}
            onDirtyChange={onDirty}
          />
        ) : (
          <>
            <dl className="flex flex-col gap-4">
              <Fact label="When">
                <span
                  data-testid="gig-when"
                  className="flex flex-wrap justify-between gap-x-3"
                >
                  <span>{dayLabel(gig.date)}</span>
                  <span className="ml-auto">{time ?? "No time yet"}</span>
                </span>
              </Fact>
              {gig.loadInTime ? (
                <Fact label="Load-in">
                  {time12(gig.loadInTime)}
                  {loadInNote ? (
                    <span
                      data-testid="gig-load-in-day-before"
                      className="ml-2 text-muted-foreground"
                    >
                      {loadInNote}
                    </span>
                  ) : null}
                </Fact>
              ) : null}
              {gig.venueName || gig.address ? (
                <Fact label="Venue">
                  <span className="flex flex-wrap justify-between gap-x-3">
                    <span className="font-medium">
                      {gig.venueName}
                      {gig.address ? null : (
                        <>
                          {" "}
                          <MapsLink href={mapsUrl(gig)} />
                        </>
                      )}
                    </span>
                    {gig.address ? (
                      <span className="ml-auto min-w-0 text-left break-words text-muted-foreground">
                        <AddressWithLink
                          address={gig.address}
                          href={mapsUrl(gig)}
                        />
                      </span>
                    ) : null}
                  </span>
                </Fact>
              ) : null}
              {hasContact ? (
                <Fact label="Point of contact">
                  {gig.contactName ? <span>{gig.contactName}</span> : null}
                  {gig.contactPhone ? (
                    <a
                      href={`tel:${gig.contactPhone}`}
                      className="block text-primary underline-offset-4 hover:underline"
                    >
                      {gig.contactPhone}
                    </a>
                  ) : null}
                  {gig.contactEmail ? (
                    <a
                      href={`mailto:${gig.contactEmail}`}
                      className="block text-primary underline-offset-4 hover:underline"
                    >
                      {gig.contactEmail}
                    </a>
                  ) : null}
                </Fact>
              ) : null}
              {gig.notes ? (
                <Fact label="Notes">
                  <span className="whitespace-pre-wrap">{gig.notes}</span>
                </Fact>
              ) : null}
            </dl>
            <div className="flex items-center justify-between gap-4">
              <label htmlFor="gig-view-public" className="text-sm font-medium">
                Show on public calendar
              </label>
              <Switch
                id="gig-view-public"
                size="md"
                checked={gig.showOnPublicCalendar}
                onCheckedChange={onTogglePublic}
              />
            </div>
          </>
        )}
      </CollapsibleSection>
      <div data-testid="gig-sections" className="flex flex-col gap-6">
        <SetlistSection builder={setlist} />
        {setlist.setlist?.items.length ? (
          <Button asChild>
            {/* A full page load lets the service worker cache the stage route. */}
            <a href={gigPath(gig, "/stage")}>Stage mode</a>
          </Button>
        ) : null}
        <MediaSection bandId={bandId} gigId={gig.id} />
        <UploadLinkButton bandId={bandId} gigId={gig.id} />
        <LineupSection builder={lineup} />
      </div>
    </div>
  );
}

/** View, edit and delete one gig in a bottom drawer. */
export function GigDrawer({
  bandId,
  gigId,
  gig,
  fallbackTitle,
  open = true,
  beside = false,
  onClose,
  registerClose,
}: {
  bandId: string;
  gigId: string;
  gig: Gig | undefined;
  /** Shown while the full gig loads. */
  fallbackTitle?: string;
  /** False while the drawer slides away after being replaced or closed. */
  open?: boolean;
  /** Sits left of the agenda sheet on wide screens instead of left of the FAB column. */
  beside?: boolean;
  onClose: () => void;
  /** Receives a closer that asks first about unsaved edits, then runs `then` once closed. */
  registerClose?: (close: ((then?: () => void) => void) | null) => void;
}) {
  const update = useUpdateGig(bandId, gigId);
  const remove = useDeleteGig(bandId, gigId);
  const [editing, setEditing] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [discard, setDiscard] = useState<"close" | "cancel" | null>(null);
  const [deleting, setDeleting] = useState(false);
  const onDirty = useCallback((d: boolean) => setDirty(d), []);
  const gigSetlist = useGigSetlist(bandId, gigId);
  const setlist = useSetlistBuilder({
    bandId,
    setlistId: gigSetlist.data?.id,
    beside,
    excludeGigId: gigId,
  });

  const { setLibraryOpen, setHistoryOpen } = setlist;
  const closeSetlistAsides = useCallback(() => {
    setLibraryOpen(false);
    setHistoryOpen(false);
  }, [setLibraryOpen, setHistoryOpen]);
  const lineup = useLineupBuilder({
    bandId,
    gigId,
    mode: setlist.mode,
    onOpenRoster: closeSetlistAsides,
  });
  const { setRosterOpen, setMemberSheetId } = lineup;
  const setlistAsideOpen = setlist.libraryOpen || setlist.historyOpen;
  useEffect(() => {
    if (setlistAsideOpen) {
      setRosterOpen(false);
      setMemberSheetId(null);
    }
  }, [setlistAsideOpen, setRosterOpen, setMemberSheetId]);

  const afterClose = useRef<(() => void) | undefined>(undefined);
  const requestClose = (then?: () => void) => {
    // A bare repeat request keeps the follow-up of the prompt already open.
    if (then) afterClose.current = then;
    if (dirty) return setDiscard("close");
    onClose();
    then?.();
  };
  const requestCloseRef = useRef(requestClose);
  useEffect(() => {
    requestCloseRef.current = requestClose;
  });
  useEffect(() => {
    if (!open || !registerClose) return;
    registerClose((then) => requestCloseRef.current(then));
    return () => registerClose(null);
  }, [open, registerClose]);
  const cancelEdit = () => (dirty ? setDiscard("cancel") : setEditing(false));

  async function save(payload: CreateGig) {
    await update.mutateAsync(payload);
    setDirty(false);
    setEditing(false);
  }

  const title = gig?.title ?? fallbackTitle ?? "Gig";
  return (
    <>
      <PickDndProvider>
        <BottomDrawer
          open={open}
          className={eventDrawerClass(setlist.besideEffective, true)}
          aside={
            <>
              <SetlistAside builder={setlist} />
              <LineupAside builder={lineup} />
              <LineupMemberSheet builder={lineup} />
            </>
          }
          onOpenChange={(open) => !open && onClose()}
          dismissible={!dirty}
          onDismissAttempt={requestClose}
          title={title}
          bodyClassName="overflow-x-hidden"
          description={EVENT_TYPES.gig.label}
          headerAction={
            <ShareButton
              path={gig ? gigPath(gig) : `/gigs/${gigId}`}
              title={title}
            />
          }
          headerLeading={
            gig ? (
              <Button
                variant="ghost"
                size="icon"
                aria-label="Delete gig"
                className="text-muted-foreground"
                onClick={() => setDeleting(true)}
              >
                <Trash2 />
              </Button>
            ) : undefined
          }
        >
          {!gig ? (
            <div className="flex justify-center py-10">
              <Loader2
                aria-label="Loading"
                className="size-5 animate-spin text-muted-foreground"
              />
            </div>
          ) : (
            <GigDetails
              bandId={bandId}
              gig={gig}
              editing={editing}
              onEdit={() => setEditing(true)}
              onSave={save}
              onCancel={cancelEdit}
              onDirty={onDirty}
              onTogglePublic={(show) =>
                update.mutate({ showOnPublicCalendar: show })
              }
              setlist={setlist}
              lineup={lineup}
            />
          )}
        </BottomDrawer>
      </PickDndProvider>

      <DiscardChangesDialog
        open={discard !== null}
        onOpenChange={(open) => {
          if (open) return;
          afterClose.current = undefined;
          setDiscard(null);
        }}
        onDiscard={() => {
          const action = discard;
          const then = afterClose.current;
          setDiscard(null);
          setDirty(false);
          if (action !== "close") return setEditing(false);
          onClose();
          then?.();
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this gig?"
        description="The gig is removed from the calendar. Its media will remain in Google Drive."
        confirmLabel="Delete gig"
        destructive
        onConfirm={() => remove.mutate(undefined, { onSuccess: onClose })}
      />
    </>
  );
}
