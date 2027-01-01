"use client";

import { STAGING_ERROR_CODES, type StagingChangelog } from "@greenroom/shared";
import { ArrowUpRight, ChevronDown, MessageSquarePlus } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { RightSheet } from "@/components/app/right-sheet";
import {
  pickOpenPath,
  requestTicketFeedback,
} from "@/components/feedback/feedback-ticket";
import { isApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { ApprovalList } from "./staging-approval";
import { BUILD_SHA } from "./staging-flag";
import {
  ChecklistList,
  NoteList,
  usePanelNotes,
  useTicketNotes,
  type Approval,
  type ChecklistItem,
  type PanelNote,
} from "./staging-notes";

function relativeTime(iso: string): string {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return "";
  const mins = Math.max(0, Math.round((Date.now() - t) / 60_000));
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function Commits({ commits }: { commits: StagingChangelog["onMain"] }) {
  // The api returns commits oldest or newest first; sort so newest is on top.
  const sorted = [...commits].sort(
    (a, b) => Date.parse(b.authoredAt) - Date.parse(a.authoredAt),
  );
  return (
    <ul className="grid gap-1.5">
      {sorted.map((c) => (
        <li key={c.sha} className="flex items-baseline gap-2 text-sm">
          <span className="min-w-0 flex-1 break-words">{c.summary}</span>
          <span className="shrink-0 text-xs text-muted-foreground">
            {relativeTime(c.authoredAt)}
          </span>
        </li>
      ))}
    </ul>
  );
}

const linkClass = "underline-offset-2 hover:underline focus-visible:underline";

const iconButtonClass =
  "-my-1 flex size-10 items-center justify-center rounded-md border text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50";

type ChangelogGroup = StagingChangelog["groups"][number];

function Group({
  group: g,
  collapsed,
  onToggle,
  canSendFeedback,
  notes,
  checklist,
  approvals,
  onSendFeedback,
}: {
  group: ChangelogGroup;
  collapsed: boolean;
  onToggle: () => void;
  canSendFeedback: boolean;
  notes: PanelNote[];
  checklist: ChecklistItem[];
  /** Undefined until the status read answers, so an approved head shows no button. */
  approvals?: Approval[];
  onSendFeedback: () => void;
}) {
  const commitsId = useId();
  // Staging does not serve an off head, so there is nothing to open.
  const openPath = g.status === "off" ? null : pickOpenPath(g.issues);
  const slugs = [...new Set(g.issues.flatMap((i) => (i.slug ? [i.slug] : [])))];
  return (
    <section
      data-testid="staging-group"
      className="grid min-w-0 grid-cols-[1.5rem_minmax(0,1fr)] gap-x-2 gap-y-2"
    >
      <button
        type="button"
        data-testid="staging-group-toggle"
        aria-expanded={!collapsed}
        aria-controls={commitsId}
        aria-label={`Commits for ${g.pr.title}`}
        onClick={onToggle}
        className="flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <ChevronDown
          aria-hidden
          className={cn(
            "size-4 transition-transform",
            collapsed && "-rotate-90",
          )}
        />
      </button>
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          <h3 className="text-sm leading-snug font-semibold break-words">
            <a
              href={g.pr.url}
              target="_blank"
              rel="noreferrer"
              className={linkClass}
            >
              {g.pr.title}
            </a>
            {g.issues.map((i) => (
              <a
                key={i.number}
                href={i.url}
                target="_blank"
                rel="noreferrer"
                title={i.title}
                aria-label={`Issue #${i.number}: ${i.title}`}
                data-testid="staging-issue-ref"
                className={cn(
                  linkClass,
                  "-my-2 -mr-1 ml-0.5 inline-block px-1 py-2 text-xs font-normal text-muted-foreground",
                )}
              >
                #{i.number}
              </a>
            ))}
            {slugs.map((slug) => (
              <span
                key={slug}
                data-testid="staging-group-slug"
                className="ml-1.5 inline-block rounded bg-muted px-1.5 py-0.5 align-middle font-mono text-[11px] leading-none font-normal break-all text-muted-foreground"
              >
                {slug}
              </span>
            ))}
          </h3>
          {g.status !== "live" ? (
            <p
              data-testid="staging-group-status"
              className="mt-1 text-xs break-words"
            >
              <span
                className={cn(
                  "font-medium",
                  g.status === "off" && "text-destructive",
                )}
              >
                {g.status === "off" ? "Not on staging" : "Updating"}
              </span>
              {g.statusReason ? (
                <span className="text-muted-foreground">
                  : {g.statusReason}
                </span>
              ) : null}
            </p>
          ) : null}
        </div>
        <div
          data-testid="staging-group-actions"
          className="flex shrink-0 items-center gap-1"
        >
          {canSendFeedback && g.issues.length > 0 ? (
            <button
              type="button"
              data-testid="staging-send-feedback"
              aria-label="Send feedback on this"
              title="Send feedback on this"
              className={iconButtonClass}
              onClick={() => {
                requestTicketFeedback({
                  issues: g.issues.map((i) => ({
                    number: i.number,
                    title: i.title,
                  })),
                  selected: g.issues[0]!.number,
                });
                onSendFeedback();
              }}
            >
              <MessageSquarePlus aria-hidden className="size-4" />
            </button>
          ) : null}
          {openPath ? (
            <Link
              href={openPath}
              data-testid="staging-open-link"
              aria-label="Open"
              title="Open"
              className={iconButtonClass}
            >
              <ArrowUpRight aria-hidden className="size-4" />
            </Link>
          ) : null}
        </div>
      </div>
      {notes.length > 0 ? (
        <NoteList notes={notes} showIssue={g.issues.length > 1} />
      ) : null}
      {checklist.length > 0 ? (
        <ChecklistList items={checklist} showIssue={g.issues.length > 1} />
      ) : null}
      {canSendFeedback && approvals ? (
        <ApprovalList group={g} approvals={approvals} checklist={checklist} />
      ) : null}
      <div
        id={commitsId}
        data-testid="staging-group-commits"
        hidden={collapsed}
        className="col-start-2 min-w-0"
      >
        <Commits commits={g.commits} />
      </div>
    </section>
  );
}

function Body({
  data,
  error,
  loading,
  collapsed,
  notes,
  checklist,
  approvals,
  onToggle,
  onSendFeedback,
}: {
  data?: StagingChangelog;
  error: unknown;
  loading: boolean;
  collapsed: ReadonlySet<number>;
  notes: ReadonlyMap<number, PanelNote[]>;
  checklist: readonly ChecklistItem[];
  approvals?: Approval[];
  onToggle: (pr: number) => void;
  onSendFeedback: () => void;
}) {
  if (loading) {
    return <p className="text-sm text-muted-foreground">Loading...</p>;
  }
  // A failed poll keeps the last list, so feedback stays reachable.
  if (!data) {
    const text =
      isApiError(error, 503) && error.code === STAGING_ERROR_CODES.notConfigured
        ? "Changelog is not set up on this server."
        : "Could not load the changelog.";
    return (
      <p role="alert" className="text-sm text-destructive">
        {text}
      </p>
    );
  }
  return (
    <div className="grid gap-5">
      {error ? (
        <p role="status" className="text-xs text-muted-foreground">
          Could not refresh the changelog. Showing the last list.
        </p>
      ) : null}
      {data.deploying ? (
        <p
          data-testid="staging-deploying"
          className="text-xs text-muted-foreground"
        >
          Deploying...
        </p>
      ) : null}
      {data.groups.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Nothing staged right now.
        </p>
      ) : (
        data.groups.map((g) => (
          <Group
            key={g.pr.number}
            group={g}
            collapsed={collapsed.has(g.pr.number)}
            onToggle={() => onToggle(g.pr.number)}
            canSendFeedback={data.ticketFeedback}
            notes={g.issues.flatMap((i) => notes.get(i.number) ?? [])}
            checklist={checklist.filter((c) =>
              g.issues.some((i) => i.number === c.issue),
            )}
            approvals={approvals}
            onSendFeedback={onSendFeedback}
          />
        ))
      )}
      <section className="grid gap-2 border-t pt-4">
        <h3 className="text-sm font-semibold">On main, not yet on prod</h3>
        {data.onMain.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing waiting.</p>
        ) : (
          <Commits commits={data.onMain} />
        )}
      </section>
    </div>
  );
}

/** Right sheet listing every staged PR and its staging status. */
export default function StagingChangelogPanel({
  open,
  onOpenChange,
  data,
  error,
  loading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  data?: StagingChangelog;
  error: unknown;
  loading: boolean;
}) {
  // Collapsed ticket (PR) numbers live here so refetches and sheet toggles keep them.
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  // Polls only while the sheet is open and the user is the feedback owner.
  const listed = useTicketNotes(open && !!data?.ticketFeedback);
  const notes = usePanelNotes(listed.data);
  const toggle = (pr: number) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(pr)) next.add(pr);
      return next;
    });
  return (
    <RightSheet
      open={open}
      onOpenChange={onOpenChange}
      title="What's new on staging"
      testId="staging-changelog-sheet"
      className="z-[44]"
      footer={
        <p
          data-testid="staging-build-stamp"
          className="px-4 py-2 text-xs text-muted-foreground"
        >
          Web build {BUILD_SHA}
        </p>
      }
    >
      <Body
        data={data}
        error={error}
        loading={loading}
        collapsed={collapsed}
        notes={notes}
        checklist={listed.data?.checklist ?? []}
        approvals={listed.data?.approvals}
        onToggle={toggle}
        onSendFeedback={() => onOpenChange(false)}
      />
    </RightSheet>
  );
}
