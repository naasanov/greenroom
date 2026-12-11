"use client";

import { gigPath, parseGigId } from "@/lib/gig-path";
import { useQueryClient } from "@tanstack/react-query";
import dynamic from "next/dynamic";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  CalendarEvent,
  Gig,
  PracticeEditResult,
  PracticeOccurrence,
} from "@greenroom/shared";
import { Fab } from "@/components/app/fab";
import { AgendaButton, AgendaSheet } from "@/components/events/agenda-sheet";
import type { CreatedEvent } from "@/components/events/create-drawer";
import { DayDrawer } from "@/components/events/day-drawer";
import {
  EventCalendar,
  type CalendarMode,
} from "@/components/events/event-calendar";
import { AddToCalendarButton } from "@/components/calendar-invites/add-to-calendar-button";
import { CalendarInvitesBanner } from "@/components/calendar-invites/calendar-invites-banner";
import { CalendarInvitesDialog } from "@/components/calendar-invites/calendar-invites-dialog";
import {
  markInvitesOpened,
  takeFirstEventNudge,
} from "@/components/calendar-invites/invite-prefs";
import { GoogleLinkReturn } from "@/components/google/google-link-return";
import { PublicCalendarExport } from "@/components/events/public-calendar-export";
import { NoAccess } from "@/components/onboarding/deep-link-views";
import { cn } from "@/lib/utils";
import { useCurrentBand } from "@/lib/current-band";
import { useDrawerStack } from "@/lib/use-drawer-stack";
import { useMediaQuery } from "@/lib/use-media-query";
import { createLocalChoice } from "@/lib/use-local-choice";
import { keys, useGig, useMe, usePracticeOccurrence } from "@/lib/queries";
import {
  useEvents,
  useGigLinkFor,
  usePracticeLinkFor,
} from "@/lib/queries/events";

// Drawers (forms, setlist builder, media) load on first use; `preloadDrawers` warms them at idle.
const loadGigDrawer = () =>
  import("@/components/events/gig-drawer").then((m) => m.GigDrawer);
const loadPracticeDrawer = () =>
  import("@/components/events/practice-drawer").then((m) => m.PracticeDrawer);
const loadCreateDrawer = () =>
  import("@/components/events/create-drawer").then((m) => m.CreateEventDrawer);
const GigDrawer = dynamic(loadGigDrawer, { ssr: false });
const PracticeDrawer = dynamic(loadPracticeDrawer, { ssr: false });
const CreateEventDrawer = dynamic(loadCreateDrawer, { ssr: false });

function preloadDrawers() {
  void loadGigDrawer();
  void loadPracticeDrawer();
  void loadCreateDrawer();
}

const useCalendarMode = createLocalChoice<CalendarMode>(
  "greenroom:calendar-mode",
  ["month", "week"],
  "month",
);

// ---- URL-driven selection ----

type Selection =
  | { kind: "gig"; gigId: string; title?: string }
  | { kind: "practice"; seriesId: string; date: string | null };

/**
 * Publishes the bottom edge of the calendar controls as --events-drawer-top so
 * event drawers (portaled to body) cap their height below the controls.
 */
function useDrawerTopVar(tab: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const root = document.documentElement;
    const update = () => {
      const header = tab.current?.querySelector(
        "[data-testid=calendar-title]",
      )?.parentElement;
      if (!header) return root.style.removeProperty("--events-drawer-top");
      const bottom = Math.max(header.getBoundingClientRect().bottom, 0);
      root.style.setProperty(
        "--events-drawer-top",
        `${Math.ceil(bottom) + 8}px`,
      );
    };
    update();
    const ro = new ResizeObserver(update);
    if (tab.current) ro.observe(tab.current);
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      ro.disconnect();
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      root.style.removeProperty("--events-drawer-top");
    };
  }, [tab]);
}

function parseSelection(
  pathname: string,
  date: string | null,
): Selection | null {
  const [, seg, id, sub] = pathname.split("/");
  // The full-screen media view (/gigs/:id/media) closes the drawer beneath it.
  if (seg === "gigs" && id && sub !== "media")
    return { kind: "gig", gigId: parseGigId(id) };
  if (seg === "practices" && id) {
    return { kind: "practice", seriesId: id, date };
  }
  return null;
}

function pathOf(sel: Selection | null): string {
  if (!sel) return "/events";
  if (sel.kind === "gig")
    return sel.title
      ? gigPath({ id: sel.gigId, title: sel.title })
      : `/gigs/${sel.gigId}`;
  return `/practices/${sel.seriesId}${sel.date ? `?date=${sel.date}` : ""}`;
}

/** Identity of a selection, independent of the URL's spelling. */
function keyOf(sel: Selection | null): string {
  if (!sel) return "none";
  return sel.kind === "gig"
    ? `gig:${sel.gigId}`
    : `practice:${sel.seriesId}:${sel.date ?? ""}`;
}

/** What an event drawer renders; frozen while the drawer slides away. */
interface EventDrawerData {
  sel: Selection;
  bandId: string;
  gig?: Gig;
  occurrenceKey?: string;
  occ?: PracticeOccurrence;
  fallbackTitle?: string;
}

/**
 * The Events tab: calendar, create drawer and the event drawer. The open event
 * mirrors the URL (`/gigs/:id`, `/practices/:id?date=`), but opening and closing
 * update local state first so the drawer never waits on a navigation.
 */
export function EventsTab({
  focusDate: focusProp,
  active = true,
}: {
  focusDate?: string;
  /** False while the tab is kept mounted but hidden behind another tab. */
  active?: boolean;
}) {
  const tabRef = useRef<HTMLDivElement>(null);
  useDrawerTopVar(tabRef);
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const qc = useQueryClient();
  const { currentBand, setCurrentBandId } = useCurrentBand();
  const bandId = currentBand?.id;
  const [mode, setMode] = useCalendarMode();
  const meId = useMe().data?.id;
  const [invitesOpen, setInvitesOpen] = useState(false);
  const [nudge, setNudge] = useState(false);
  const openInvites = () => {
    if (meId && bandId) markInvitesOpened(meId, bandId);
    setNudge(false);
    setInvitesOpen(true);
  };

  useEffect(() => {
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (id: number) => void;
    };
    if (!w.requestIdleCallback) {
      const t = window.setTimeout(preloadDrawers, 1500);
      return () => window.clearTimeout(t);
    }
    const id = w.requestIdleCallback(preloadDrawers);
    return () => w.cancelIdleCallback?.(id);
  }, []);

  // Selection: local state mirrors the URL; `pending` holds a navigation we started.
  const urlSelection = parseSelection(pathname, search.get("date"));
  const urlKey = keyOf(urlSelection);
  const [sel, setSel] = useState<Selection | null>(urlSelection);
  const [prevUrlKey, setPrevUrlKey] = useState(urlKey);
  const [pending, setPending] = useState<string | null>(null);
  if (urlKey !== prevUrlKey) {
    setPrevUrlKey(urlKey);
    if (pending !== null) {
      if (pending === urlKey) setPending(null);
    } else {
      setSel(urlSelection);
    }
  }
  const selRef = useRef(sel);
  useEffect(() => {
    selRef.current = sel;
  }, [sel]);

  const go = useCallback(
    (next: Selection | null, how: "push" | "replace") => {
      selRef.current = next;
      setSel(next);
      setPending(keyOf(next) === urlKey ? null : keyOf(next));
      router[how](pathOf(next));
    },
    [router, urlKey],
  );

  /** Closes `target` only if it is still the open event (late outside-tap closes are ignored). */
  const close = useCallback(
    (target: Selection) => {
      if (keyOf(selRef.current) !== keyOf(target)) return;
      go(null, "replace");
    },
    [go],
  );

  // Resolve the selection to a band and read its data.
  const gigLink = useGigLinkFor(sel?.kind === "gig" ? sel.gigId : null);
  const practiceLink = usePracticeLinkFor(
    sel?.kind === "practice" ? sel.seriesId : null,
    sel?.kind === "practice" ? sel.date : null,
  );
  const link = sel?.kind === "gig" ? gigLink : practiceLink;
  const linkBandId = link.data?.bandId;
  const gig = useGig(
    sel?.kind === "gig" ? linkBandId : undefined,
    sel?.kind === "gig" ? sel.gigId : "",
  );
  const occKey =
    practiceLink.data && sel?.kind === "practice"
      ? practiceLink.data.occurrenceKey
      : null;
  const occ = usePracticeOccurrence(
    sel?.kind === "practice" ? linkBandId : undefined,
    sel?.kind === "practice" ? sel.seriesId : "",
    occKey,
  );

  // A link into another band switches to it once; a later manual switch closes the drawer.
  const adopted = useRef<string | null>(null);
  const prevBand = useRef(bandId);
  useEffect(() => {
    const was = prevBand.current;
    prevBand.current = bandId;
    if (!sel || !linkBandId) return;
    const key = keyOf(sel);
    if (adopted.current !== key) {
      adopted.current = key;
      if (bandId !== linkBandId) setCurrentBandId(linkBandId);
      return;
    }
    if (was === linkBandId && bandId !== linkBandId) close(sel);
  }, [sel, linkBandId, bandId, setCurrentBandId, close]);

  // Calendar data.
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const events = useEvents(bandId, range);
  // The day whose event list is open; phone month view only.
  const [day, setDay] = useState<string | null>(null);
  const onRangeChange = useCallback((next: { from: string; to: string }) => {
    setDay(null);
    setRange((r) => (r?.from === next.from && r.to === next.to ? r : next));
  }, []);
  const eventList = useMemo(() => events.data ?? [], [events.data]);
  const fallbackTitle = useMemo(() => {
    if (!sel) return undefined;
    return eventList.find((e) =>
      sel.kind === "gig"
        ? e.id === sel.gigId
        : e.type === "practice" && e.seriesId === sel.seriesId,
    )?.title;
  }, [eventList, sel]);

  // Create drawer.
  const [create, setCreate] = useState({ open: false, date: "", nonce: 0 });
  const lastClosed = useRef<number | null>(null);
  // The create drawer is portaled to body, so it closes when another tab takes over.
  if (!active && create.open) setCreate({ ...create, open: false });
  const createGuard = useRef<((proceed: () => void) => boolean) | null>(null);
  const registerCreateGuard = useCallback(
    (fn: ((proceed: () => void) => boolean) | null) => {
      createGuard.current = fn;
    },
    [],
  );
  /** Closes any open event and starts a fresh create form on `date`. */
  const startCreate = (date: string) => {
    if (selRef.current) go(null, "replace");
    setCreate((c) => ({ open: true, date, nonce: c.nonce + 1 }));
  };
  const openCreate = (date: string) => {
    // The outside pointerdown already closed (or guarded) the drawer for the
    // day it shows, so the click that follows must not reopen it.
    const closed = lastClosed.current;
    if (date && create.date === date) {
      if (create.open || (closed && performance.now() - closed < 600)) return;
    }
    // A different day while the form holds input asks before replacing it.
    if (create.open && createGuard.current?.(() => startCreate(date))) return;
    startCreate(date);
  };
  // The day list replaces any open event or create drawer.
  const phone = useMediaQuery("(max-width: 639px)");
  // Tapping the listed day closes its list, whether the outside-tap dismissal
  // (deferred to click by Radix) lands before or after the day click.
  const dayAtPress = useRef<string | null>(null);
  const openDay = (date: string) => {
    if (date === dayAtPress.current) return setDay(null);
    const show = () => {
      if (selRef.current) go(null, "replace");
      setCreate((c) => ({ ...c, open: false }));
      setDay(date);
    };
    if (create.open && createGuard.current?.(show)) return;
    // An open event closes first, asking if it has unsaved edits.
    if (selRef.current && eventClose.current) return eventClose.current(show);
    show();
  };
  if (day && (!active || !phone || mode !== "month" || sel || create.open))
    setDay(null);
  const dayEntries = useDrawerStack<{ date: string }>(
    day ? { key: day, data: { date: day } } : null,
  );
  // Close functions the open drawers register, so the FAB closes them through
  // their own unsaved-changes prompts.
  const createClose = useRef<(() => void) | null>(null);
  const eventClose = useRef<((then?: () => void) => void) | null>(null);
  const registerCreateClose = useCallback((fn: (() => void) | null) => {
    createClose.current = fn;
  }, []);
  const registerEventClose = useCallback(
    (fn: ((then?: () => void) => void) | null) => {
      eventClose.current = fn;
    },
    [],
  );
  // A press on the FAB first lands as an outside press that closes whatever is
  // open, so the click must know a drawer was open when the press began.
  const fabHadDrawer = useRef(false);
  const onFabPressStart = () => {
    fabHadDrawer.current = create.open || selRef.current !== null;
  };
  const onFabClick = () => {
    const hadDrawer = fabHadDrawer.current;
    fabHadDrawer.current = false;
    if (create.open) return createClose.current?.();
    if (selRef.current) return eventClose.current?.();
    if (!hadDrawer) openCreate("");
  };
  // The agenda defaults open on wide screens until the user picks a state.
  const wide = useMediaQuery("(min-width: 768px)");
  const [agendaChoice, setAgendaOpen] = useState<boolean | null>(null);
  const agendaOpen = agendaChoice ?? wide;
  const [jumpDate, setJumpDate] = useState<string | undefined>();
  // Agenda taps blank the focus for one commit, then jump, so a repeat tap re-navigates.
  const pendingJump = useRef<string | null>(null);
  useEffect(() => {
    if (jumpDate !== "" || !pendingJump.current) return;
    const next = pendingJump.current;
    pendingJump.current = null;
    setJumpDate(next);
  }, [jumpDate]);

  // Event drawers stay mounted while sliding away so a replacement overlaps them.
  const [instantKey, setInstantKey] = useState<string | null>(null);
  const eventDrawer: EventDrawerData | null =
    sel?.kind === "gig" && gigLink.data
      ? {
          sel,
          bandId: gigLink.data.bandId,
          gig: gig.data,
          fallbackTitle,
        }
      : sel?.kind === "practice" && practiceLink.data && occKey
        ? {
            sel,
            bandId: practiceLink.data.bandId,
            occurrenceKey: occKey,
            occ: occ.data,
            fallbackTitle,
          }
        : null;
  const selKey = keyOf(sel);
  if (instantKey && selKey !== instantKey) setInstantKey(null);
  const drawerEntries = useDrawerStack<EventDrawerData>(
    eventDrawer && sel
      ? {
          key: keyOf(sel),
          data: eventDrawer,
          instant: keyOf(sel) === instantKey,
        }
      : null,
  );

  function openEvent(ev: CalendarEvent) {
    if (!bandId) return;
    if (ev.type === "gig") {
      qc.setQueryData(keys.link("gigs", ev.id), { bandId, gigId: ev.id });
      go({ kind: "gig", gigId: ev.id, title: ev.title }, "push");
    } else {
      qc.setQueryData(keys.link("practices", ev.seriesId, ev.date), {
        bandId,
        seriesId: ev.seriesId,
        occurrenceKey: ev.occurrenceKey,
      });
      go({ kind: "practice", seriesId: ev.seriesId, date: ev.date }, "push");
    }
  }

  /** Agenda taps always bring the event's date into view, even when re-selecting. */
  function jumpTo(date: string) {
    pendingJump.current = date;
    setJumpDate("");
  }

  function selectFromAgenda(ev: CalendarEvent) {
    jumpTo(ev.date);
    openEvent(ev);
  }

  function selectFromCalendar(ev: CalendarEvent) {
    setJumpDate(undefined);
    openEvent(ev);
  }

  /** Hands the create drawer off to the new event's drawer and shows its date. */
  function openCreated(created: CreatedEvent) {
    if (!bandId) return;
    if (meId && takeFirstEventNudge(meId)) setNudge(true);
    if (created.kind === "gig") {
      const { gig: made } = created;
      qc.setQueryData(keys.gig(bandId, made.id), made);
      qc.setQueryData(keys.link("gigs", made.id), {
        bandId,
        gigId: made.id,
      });
      jumpTo(made.date);
      go({ kind: "gig", gigId: made.id, title: made.title }, "push");
    } else {
      const { series } = created;
      jumpTo(series.startDate);
      go(
        { kind: "practice", seriesId: series.id, date: series.startDate },
        "push",
      );
    }
  }

  function followEdit(result: PracticeEditResult) {
    const next = result.occurrence;
    if (!bandId || !next) return go(null, "replace");
    setInstantKey(
      keyOf({ kind: "practice", seriesId: next.seriesId, date: next.date }),
    );
    qc.setQueryData(keys.link("practices", next.seriesId, next.date), {
      bandId,
      seriesId: next.seriesId,
      occurrenceKey: next.occurrenceKey,
    });
    go(
      { kind: "practice", seriesId: next.seriesId, date: next.date },
      "replace",
    );
  }

  if (link.isError && sel) return <NoAccess error={link.error} tab="events" />;

  const focusDate =
    jumpDate === ""
      ? undefined
      : (jumpDate ??
        (sel?.kind === "gig"
          ? gig.data?.date
          : sel?.kind === "practice"
            ? (occ.data?.date ?? sel.date ?? undefined)
            : undefined) ??
        focusProp);

  return (
    <div
      className={cn(
        "transition-[padding] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
        agendaOpen && "md:pr-[26rem]",
      )}
    >
      <div
        ref={tabRef}
        data-testid="events-tab"
        data-focus-date={focusDate}
        className="mx-auto w-full max-w-5xl px-3 py-4 pb-28 md:pb-24"
      >
        {bandId ? (
          <>
            <CalendarInvitesBanner
              bandId={bandId}
              nudge={nudge}
              onNudgeDismiss={() => setNudge(false)}
              onOpen={openInvites}
            />
            <GoogleLinkReturn bandId={bandId} />
          </>
        ) : null}
        {practiceLink.data && sel?.kind === "practice" && occKey === null ? (
          <p
            role="status"
            className="mx-auto mb-3 w-fit rounded-2xl bg-muted px-4 py-2 text-sm text-muted-foreground"
          >
            This practice has no occurrence on that date.
          </p>
        ) : null}

        <div onPointerDownCapture={() => (dayAtPress.current = day)}>
          <EventCalendar
            mode={mode}
            onModeChange={setMode}
            focusDate={focusDate}
            events={eventList}
            onRangeChange={onRangeChange}
            onDayClick={phone && mode === "month" ? openDay : openCreate}
            onEventClick={selectFromCalendar}
            headerAction={
              bandId ? (
                <div className="flex items-center gap-1">
                  <AddToCalendarButton onClick={openInvites} />
                  <PublicCalendarExport bandId={bandId} />
                </div>
              ) : null
            }
            selectedEvent={
              sel?.kind === "gig"
                ? { type: "gig", id: sel.gigId }
                : sel
                  ? { type: "practice", seriesId: sel.seriesId, date: sel.date }
                  : null
            }
          />
        </div>

        {bandId ? (
          <CalendarInvitesDialog
            bandId={bandId}
            open={invitesOpen}
            onOpenChange={setInvitesOpen}
          />
        ) : null}

        {agendaOpen ? null : (
          <AgendaButton onClick={() => setAgendaOpen(true)} />
        )}
        {agendaOpen && !wide ? null : (
          <Fab
            label="Add event"
            onPressStart={onFabPressStart}
            onClick={onFabClick}
            className={cn(
              "transition-[right] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none",
              agendaOpen && "md:right-[27rem]",
            )}
          />
        )}

        <AgendaSheet
          open={agendaOpen}
          onOpenChange={setAgendaOpen}
          bandId={bandId}
          onSelect={selectFromAgenda}
        />

        {bandId ? (
          <CreateEventDrawer
            key={create.nonce}
            bandId={bandId}
            open={create.open}
            defaultDate={create.date}
            beside={agendaOpen}
            registerClose={registerCreateClose}
            registerGuard={registerCreateGuard}
            onOpenChange={(open) => {
              if (!open) lastClosed.current = performance.now();
              setCreate((c) => ({ ...c, open }));
            }}
            onCreated={openCreated}
          />
        ) : null}

        {dayEntries.map((entry) => {
          const { date } = entry.data;
          // A late outside-tap close only applies to the day it was shown for.
          const closeDay = () => setDay((d) => (d === date ? null : d));
          return (
            <DayDrawer
              key={entry.id}
              open={entry.open}
              date={date}
              events={eventList}
              onClose={closeDay}
              onSelect={(ev) => {
                closeDay();
                selectFromCalendar(ev);
              }}
              onAdd={() => {
                closeDay();
                startCreate(date);
              }}
            />
          );
        })}

        {drawerEntries.map((entry) => {
          const { sel: target, bandId: drawerBand } = entry.data;
          return target.kind === "gig" ? (
            <GigDrawer
              key={entry.id}
              open={entry.open}
              beside={agendaOpen}
              bandId={drawerBand}
              gigId={target.gigId}
              gig={entry.data.gig}
              fallbackTitle={entry.data.fallbackTitle}
              onClose={() => close(target)}
              registerClose={registerEventClose}
            />
          ) : (
            <PracticeDrawer
              key={entry.id}
              open={entry.open}
              beside={agendaOpen}
              bandId={drawerBand}
              seriesId={target.seriesId}
              occurrenceKey={entry.data.occurrenceKey!}
              occ={entry.data.occ}
              fallbackTitle={entry.data.fallbackTitle}
              onClose={() => close(target)}
              registerClose={registerEventClose}
              onEdited={followEdit}
            />
          );
        })}
      </div>
    </div>
  );
}
