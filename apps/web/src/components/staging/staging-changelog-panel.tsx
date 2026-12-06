"use client";

import { STAGING_ERROR_CODES, type StagingChangelog } from "@greenroom/shared";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { RightSheet } from "@/components/app/right-sheet";
import {
  pickOpenPath,
  requestTicketFeedback,
} from "@/components/feedback/feedback-ticket";
import { isApiError } from "@/lib/api";
import { cn } from "@/lib/utils";
import { BUILD_SHA } from "./staging-flag";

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

type ChangelogGroup = StagingChangelog["groups"][number];

function Group({
  group: g,
  collapsed,
  onToggle,
  canSendFeedback,
  onSendFeedback,
}: {
  group: ChangelogGroup;
  collapsed: boolean;
  onToggle: () => void;
  canSendFeedback: boolean;
  onSendFeedback: () => void;
}) {
  const commitsId = useId();
  // Staging does not serve an off head, so there is nothing to open.
  const openPath = g.status === "off" ? null : pickOpenPath(g.issues);
  return (
    <section data-testid="staging-group" className="grid min-w-0 gap-2">
      <div className="flex items-start gap-2">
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
        <div className="min-w-0 flex-1">
          <h3 className="text-sm leading-snug font-semibold">
            <a
              href={g.pr.url}
              target="_blank"
              rel="noreferrer"
              className={linkClass}
            >
              {g.pr.title}
            </a>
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
          {g.issues.length > 0 ? (
            <ul className="mt-1 grid gap-0.5 text-xs text-muted-foreground">
              {g.issues.map((i) => (
                <li key={i.number}>
                  <a
                    href={i.url}
                    target="_blank"
                    rel="noreferrer"
                    className={linkClass}
                  >
                    #{i.number} {i.title}
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        <div
          data-testid="staging-group-actions"
          className="flex shrink-0 flex-wrap items-center justify-end gap-1"
        >
          {canSendFeedback && g.issues.length > 0 ? (
            <button
              type="button"
              data-testid="staging-send-feedback"
              className="rounded-md border px-2 py-1 text-xs font-medium hover:bg-muted"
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
              Send feedback on this
            </button>
          ) : null}
          {openPath ? (
            <Link
              href={openPath}
              data-testid="staging-open-link"
              className="rounded-md border px-2 py-1 text-xs font-medium hover:bg-muted"
            >
              Open
            </Link>
          ) : null}
        </div>
      </div>
      <div
        id={commitsId}
        data-testid="staging-group-commits"
        hidden={collapsed}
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
  onToggle,
  onSendFeedback,
}: {
  data?: StagingChangelog;
  error: unknown;
  loading: boolean;
  collapsed: ReadonlySet<number>;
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
        onToggle={toggle}
        onSendFeedback={() => onOpenChange(false)}
      />
    </RightSheet>
  );
}
