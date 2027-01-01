"use client";

import {
  FEEDBACK_STATUS_LABELS,
  ticketNotesSchema,
  type FeedbackStatus,
  type TicketNotes,
} from "@greenroom/shared";
import { Check, Circle, Eye, Rocket } from "lucide-react";
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from "@tanstack/react-query";
import { useEffect, useState, useSyncExternalStore } from "react";
import {
  forgetSentTicketNotes,
  getSentTicketNotes,
  subscribeTicketFeedback,
} from "@/components/feedback/feedback-ticket";
import { api } from "@/lib/api";
import { cn } from "@/lib/utils";
import { STAGING_ENABLED } from "./staging-flag";

const POLL_MS = 5_000;

/** Ticket feedback notes with their status, polled only while `enabled` (panel open, owner). */
export function useTicketNotes(enabled: boolean) {
  return useQuery({
    queryKey: NOTES_KEY,
    queryFn: () => api("/feedback/status", { schema: ticketNotesSchema }),
    enabled: STAGING_ENABLED && enabled,
    // Stops polling once a read fails; reopening the panel retries.
    refetchInterval: (q) => (q.state.status === "error" ? false : POLL_MS),
    refetchIntervalInBackground: false,
    retry: false,
  });
}

export const ICONS = {
  none: Circle,
  eyes: Eye,
  rocket: Rocket,
  tested: Check,
} as const;
const noNotes: TicketNotes["notes"] = [];
export const NOTES_KEY = ["staging", "ticket-notes"] as const;

export interface PanelNote {
  key: string;
  issue: number;
  note: string;
  status: FeedbackStatus;
}

/**
 * Listed notes plus notes sent this session that the api has not listed yet
 * (hollow circle), grouped by issue number.
 */
export function usePanelNotes(listed: TicketNotes | undefined) {
  const sent = useSyncExternalStore(
    subscribeTicketFeedback,
    getSentTicketNotes,
    getSentTicketNotes,
  );
  const notes = listed?.notes ?? noNotes;
  const byIssue = new Map<number, PanelNote[]>();
  const add = (n: PanelNote) =>
    byIssue.set(n.issue, [...(byIssue.get(n.issue) ?? []), n]);
  const listedIds = new Set(notes.map((n) => n.submissionId));
  useEffect(() => forgetSentTicketNotes(listedIds));
  for (const n of notes) add({ key: `c${n.id}`, ...n });
  for (const { submissionId: id, ...s } of sent) {
    if (!listedIds.has(id)) add({ key: `s${id}`, status: "none", ...s });
  }
  return byIssue;
}

/** The notes under one staged group, each with its status icon. */
export function NoteList({
  notes,
  showIssue,
}: {
  notes: PanelNote[];
  showIssue: boolean;
}) {
  return (
    <ul
      data-testid="staging-notes"
      className="col-start-2 grid min-w-0 gap-1.5"
    >
      {notes.map((n) => {
        const Icon = ICONS[n.status];
        const label = FEEDBACK_STATUS_LABELS[n.status];
        return (
          <li
            key={n.key}
            data-testid="staging-note"
            data-status={n.status}
            className="flex min-w-0 items-start gap-2 text-sm"
          >
            <Icon
              role="img"
              aria-label={label}
              className={cn(
                "mt-0.5 size-4 shrink-0",
                n.status === "none" && "text-muted-foreground",
                (n.status === "rocket" || n.status === "tested") &&
                  "text-primary",
              )}
            />
            <span className="min-w-0 flex-1 break-words whitespace-pre-line">
              {showIssue ? (
                <span className="text-xs text-muted-foreground">
                  #{n.issue}{" "}
                </span>
              ) : null}
              {n.note}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

export type ChecklistItem = TicketNotes["checklist"][number];
export type Approval = TicketNotes["approvals"][number];

/** Sets one checklist item's status in the cached notes. */
function setItemStatus(
  qc: QueryClient,
  id: number,
  status: ChecklistItem["status"],
) {
  qc.setQueryData<TicketNotes>(NOTES_KEY, (old) =>
    old
      ? {
          ...old,
          checklist: old.checklist.map((c) =>
            c.id === id ? { ...c, status } : c,
          ),
        }
      : old,
  );
}

/**
 * Adds the app's +1 to a checklist item. The icon flips at once, reverts on
 * failure and the next read confirms it; `pending` holds the ids in flight.
 */
function useMarkTested() {
  const qc = useQueryClient();
  const [pending, setPending] = useState<ReadonlySet<number>>(new Set());
  const track = (id: number, on: boolean) =>
    setPending((p) => {
      const next = new Set(p);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  const mutation = useMutation({
    mutationFn: (id: number) =>
      api(`/feedback/checklist/${id}/tested`, { method: "POST" }),
    onMutate: async (id) => {
      track(id, true);
      await qc.cancelQueries({ queryKey: NOTES_KEY });
      const previous = qc
        .getQueryData<TicketNotes>(NOTES_KEY)
        ?.checklist.find((c) => c.id === id)?.status;
      setItemStatus(qc, id, "tested");
      return { previous };
    },
    onError: (_e, id, ctx) => {
      if (ctx?.previous) setItemStatus(qc, id, ctx.previous);
    },
    onSettled: (_d, _e, id) => {
      track(id, false);
      return qc.invalidateQueries({ queryKey: NOTES_KEY });
    },
  });
  return { mark: mutation.mutate, pending };
}

/** The pipeline's test checklist under one staged group, with a Mark tested button on each deployed (rocket) item. */
export function ChecklistList({
  items,
  showIssue,
}: {
  items: ChecklistItem[];
  showIssue: boolean;
}) {
  const { mark, pending } = useMarkTested();
  return (
    <ul
      data-testid="staging-checklist"
      className="col-start-2 grid min-w-0 gap-1.5"
    >
      {items.map((c) => {
        const Icon = ICONS[c.status];
        const label = FEEDBACK_STATUS_LABELS[c.status];
        return (
          <li
            key={c.id}
            data-testid="staging-checklist-item"
            data-status={c.status}
            className="flex min-w-0 items-start gap-2 text-sm"
          >
            <Icon
              role="img"
              aria-label={label}
              className={cn(
                "mt-0.5 size-4 shrink-0",
                c.status === "none" && "text-muted-foreground",
                (c.status === "rocket" || c.status === "tested") &&
                  "text-primary",
              )}
            />
            <span className="min-w-0 flex-1 break-words whitespace-pre-line">
              {showIssue ? (
                <span className="text-xs text-muted-foreground">
                  #{c.issue}{" "}
                </span>
              ) : null}
              {c.text}
            </span>
            {c.status === "rocket" ? (
              <button
                type="button"
                data-testid="staging-mark-tested"
                aria-label={`Mark tested: ${c.text}`}
                disabled={pending.has(c.id)}
                onClick={() => mark(c.id)}
                className="-my-2 min-h-9 shrink-0 rounded-md border px-3 text-xs outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
              >
                Mark tested
              </button>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}
