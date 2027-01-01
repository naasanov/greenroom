"use client";

import {
  APPROVAL_STATUS_LABELS,
  type StagingChangelog,
  type TicketNotes,
} from "@greenroom/shared";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Toast } from "@/components/ui/toast";
import { api, isApiError } from "@/lib/api";
import { useSingleFlight } from "@/lib/use-single-flight";
import { cn } from "@/lib/utils";
import {
  ICONS,
  NOTES_KEY,
  type Approval,
  type ChecklistItem,
} from "./staging-notes";

type Group = StagingChangelog["groups"][number];

function untestedText(count: number): string {
  if (count === 0) return "No checklist items are untested.";
  return count === 1
    ? "1 checklist item is still untested."
    : `${count} checklist items are still untested.`;
}

/** One issue's approval of the shown head: the button, or the status icon once approved. */
function ApprovalRow({
  issue,
  headSha,
  approval,
  untested,
  others,
  showIssue,
  onError,
}: {
  issue: number;
  headSha: string;
  approval?: Approval;
  untested: number;
  /** The other issues the same PR closes. */
  others: Group["issues"];
  showIssue: boolean;
  onError: (message: string | null) => void;
}) {
  const qc = useQueryClient();
  // The head the confirm was opened on: the only one Approve may send.
  const [shown, setShown] = useState(headSha);
  const moved = shown !== headSha;
  const { run, pending } = useSingleFlight(async (sha: string) => {
    onError(null);
    try {
      await api(`/feedback/tickets/${issue}/approval`, {
        method: "POST",
        body: { headSha: sha },
      });
      await qc.cancelQueries({ queryKey: NOTES_KEY });
      qc.setQueryData<TicketNotes>(NOTES_KEY, (old) =>
        old
          ? {
              ...old,
              approvals: [
                ...old.approvals,
                { id: 0, issue, sha, status: "none" },
              ],
            }
          : old,
      );
    } catch (e) {
      onError(isApiError(e) ? e.message : "Could not approve the ticket");
      // A refusal can mean the shown head is stale.
      void qc.invalidateQueries({ queryKey: ["staging", "changelog"] });
    }
    void qc.invalidateQueries({ queryKey: NOTES_KEY });
  });
  const Icon = approval ? ICONS[approval.status] : null;
  const suffix = showIssue ? ` #${issue}` : "";
  return (
    <li
      data-testid="staging-approval"
      data-status={approval?.status}
      className="flex min-w-0 items-center gap-2 text-sm"
    >
      {approval && Icon ? (
        <>
          <Icon
            role="img"
            aria-label={APPROVAL_STATUS_LABELS[approval.status]}
            className={cn(
              "size-4 shrink-0",
              approval.status === "none" && "text-muted-foreground",
              approval.status === "rocket" && "text-primary",
            )}
          />
          <span>Approved for prod{suffix}</span>
        </>
      ) : (
        <AlertDialog>
          <AlertDialogTrigger asChild>
            <button
              type="button"
              data-testid="staging-approve"
              disabled={pending}
              onClick={() => setShown(headSha)}
              className="min-h-9 rounded-md border px-3 text-xs outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              Approve for prod{suffix}
            </button>
          </AlertDialogTrigger>
          <AlertDialogContent
            // The right sheet listens for Escape too; only the dialog closes.
            onEscapeKeyDown={(e) => e.stopPropagation()}
          >
            <AlertDialogHeader className="min-w-0">
              <AlertDialogTitle>Approve #{issue} for prod?</AlertDialogTitle>
              <AlertDialogDescription asChild>
                <div className="grid min-w-0 gap-2 [overflow-wrap:anywhere]">
                  <p>
                    Build <code>{shown.slice(0, 7)}</code>
                  </p>
                  {others.length > 0 ? (
                    <p>
                      Approving ships the whole PR, including{" "}
                      {others.map((o) => `#${o.number} ${o.title}`).join(", ")}.
                    </p>
                  ) : null}
                  <p>{untestedText(untested)}</p>
                  {moved ? (
                    <p role="alert" className="text-destructive">
                      The PR has a newer commit. Cancel and reopen to review it.
                    </p>
                  ) : null}
                </div>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Cancel</AlertDialogCancel>
              <AlertDialogAction
                disabled={moved}
                onClick={() => void run(shown)}
              >
                Approve
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </li>
  );
}

/** "Approve for prod" per issue of a staged group; only a live head can be approved. */
export function ApprovalList({
  group: g,
  approvals,
  checklist,
}: {
  group: Group;
  approvals: Approval[];
  /** The checklist items of all the group's issues. */
  checklist: ChecklistItem[];
}) {
  // Held here so the toast outlives a row that a changelog refresh removes.
  const [error, setError] = useState<string | null>(null);
  const rows = g.issues
    .map((i) => ({
      issue: i.number,
      approval: approvals.find(
        (a) => a.issue === i.number && a.sha === g.pr.headSha,
      ),
    }))
    .filter((r) => r.approval || g.status === "live");
  // Approving any issue ships the whole PR, so this counts the group's items.
  const untested = checklist.filter((c) => c.status !== "tested").length;
  return (
    <>
      {rows.length > 0 ? (
        <ul className="col-start-2 grid min-w-0 gap-1.5">
          {rows.map((r) => (
            <ApprovalRow
              key={r.issue}
              {...r}
              headSha={g.pr.headSha}
              untested={untested}
              others={g.issues.filter((i) => i.number !== r.issue)}
              showIssue={g.issues.length > 1}
              onError={setError}
            />
          ))}
        </ul>
      ) : null}
      {error
        ? createPortal(
            <Toast
              testId="staging-approve-error"
              resetKey={error}
              onDismiss={() => setError(null)}
              className="bottom-[calc(var(--tabbar-h)+env(safe-area-inset-bottom)+5rem)] bg-foreground text-background"
            >
              <span className="[overflow-wrap:anywhere]">{error}</span>
            </Toast>,
            document.body,
          )
        : null}
    </>
  );
}
