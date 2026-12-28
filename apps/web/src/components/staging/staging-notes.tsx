"use client";

import {
  FEEDBACK_STATUS_LABELS,
  ticketNotesSchema,
  type FeedbackStatus,
  type TicketNotes,
} from "@greenroom/shared";
import { Circle, Eye, Rocket } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useSyncExternalStore } from "react";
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
    queryKey: ["staging", "ticket-notes"],
    queryFn: () => api("/feedback/status", { schema: ticketNotesSchema }),
    enabled: STAGING_ENABLED && enabled,
    // Stops polling once a read fails; reopening the panel retries.
    refetchInterval: (q) => (q.state.status === "error" ? false : POLL_MS),
    refetchIntervalInBackground: false,
    retry: false,
  });
}

const ICONS = { none: Circle, eyes: Eye, rocket: Rocket } as const;
const noNotes: TicketNotes["notes"] = [];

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
                n.status === "rocket" && "text-primary",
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
