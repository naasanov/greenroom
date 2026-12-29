"use client";

import { MessageSquarePlus, X } from "lucide-react";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import {
  FEEDBACK_CATEGORIES,
  FEEDBACK_ERROR_CODES,
  FEEDBACK_MESSAGE_MAX,
  type FeedbackCategory,
  type FeedbackRequest,
} from "@greenroom/shared";
import { NAV_TABS } from "@/components/app/app-shell";
import { NativeSelect } from "@/components/events/form-parts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { api, isApiError } from "@/lib/api";
import { feedbackOpenerProps } from "@/lib/feedback-window";
import { cn } from "@/lib/utils";
import { BUILD_SHA } from "@/components/staging/staging-flag";
import {
  addSentTicketNote,
  clearTicketFeedback,
  getTicketFeedback,
  selectTicketIssue,
  subscribeTicketFeedback,
  ticketBuildSha,
  type TicketRequest,
} from "./feedback-ticket";
import { FeedbackFrame } from "./feedback-frame";
import {
  deliverFeedback,
  isRestartFailure,
  submissionFor,
} from "./feedback-send";

// Deep-link segments map to the nav tab they live under.
const DEEP_LINK_TABS: Record<string, string> = {
  gigs: "events",
  practices: "events",
  songs: "library",
};

/** Label of the nav tab whose route contains the path, else "Other". */
function areaForPath(pathname: string): string {
  const segment = pathname.split("/")[1] ?? "";
  const key = DEEP_LINK_TABS[segment] ?? segment;
  return NAV_TABS.find((t) => t.key === key)?.label ?? "Other";
}

function errorText(e: unknown): string {
  if (isRestartFailure(e)) {
    return "We could not reach the server, it may still be restarting. Your note is kept here. Sending it again unchanged will not post it twice.";
  }
  if (isApiError(e, 429)) {
    return "You have sent a lot of feedback recently. Please try again later.";
  }
  if (isApiError(e, 403) && e.code === FEEDBACK_ERROR_CODES.ticketNotAllowed) {
    return "Feedback on a ticket is only available to the staging owner.";
  }
  if (isApiError(e, 409) && e.code === FEEDBACK_ERROR_CODES.ticketNotStaged) {
    return "That ticket is no longer on staging. Remove it to send general feedback.";
  }
  if (isApiError(e, 503) && e.code === FEEDBACK_ERROR_CODES.notConfigured) {
    return "Feedback is not set up on this server yet.";
  }
  return "We could not send your feedback. Please try again.";
}

/** Pixels of the layout viewport covered by the on-screen keyboard. */
function useKeyboardGap(active: boolean): number {
  const [gap, setGap] = useState(0);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) return;
    const update = () =>
      setGap(Math.max(0, Math.round(window.innerHeight - vv.height)));
    update();
    vv.addEventListener("resize", update);
    return () => {
      vv.removeEventListener("resize", update);
      setGap(0);
    };
  }, [active]);
  return gap;
}

const COUNTER_THRESHOLD = FEEDBACK_MESSAGE_MAX * 0.9;

const noopSubscribe = () => () => {};

/** Unsent text, kept at module scope so it survives closing and remounting. */
let draft = "";

/**
 * Header icon button that opens a draggable window (a right-hand sheet on
 * phones) for sending feedback as a GitHub issue. It is non-modal, floats above
 * drawers and dialogs, and only closes via its own controls.
 */
export function FeedbackWidget({ bandId }: { bandId?: string }) {
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState(draft);
  const [sending, setSending] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sentOnTicket, setSentOnTicket] = useState(false);
  const ticket = useSyncExternalStore(
    subscribeTicketFeedback,
    getTicketFeedback,
    () => null,
  );
  const [seenTicket, setSeenTicket] = useState<TicketRequest | null>(null);
  const [category, setCategory] = useState<FeedbackCategory | "">("");
  // A manual Area pick wins; otherwise the area follows the current page.
  const [areaPick, setAreaPick] = useState<string | null>(null);
  const pathname = usePathname();
  const area = areaPick ?? areaForPath(pathname);
  const keyboardGap = useKeyboardGap(open);
  // The sheet is portaled to body: the header's blur and z-index would trap it.
  const canPortal = useSyncExternalStore(
    noopSubscribe,
    () => true,
    () => false,
  );
  const openerRef = useRef<HTMLButtonElement>(null);

  // Form state resets on open, so the success view stays put while closing.
  function openSheet() {
    if (open) return;
    setSent(false);
    setError(null);
    setAreaPick(null);
    setOpen(true);
  }

  // A new ticket request opens the sheet with a fresh form.
  if (ticket !== seenTicket) {
    setSeenTicket(ticket);
    if (ticket && !seenTicket && !open) {
      setSent(false);
      setError(null);
      setAreaPick(null);
      setOpen(true);
    }
  }

  // Non-modal, so focus is moved in on open and handed back on close by hand.
  useEffect(() => {
    if (!open) return;
    document
      .getElementById("feedback-category")
      ?.focus({ preventScroll: true });
  }, [open, canPortal]);

  function changeOpen(next: boolean) {
    if (!next) {
      const sheet = document.querySelector('[data-testid="feedback-sheet"]');
      if (sheet?.contains(document.activeElement)) openerRef.current?.focus();
    }
    if (!next) clearTicketFeedback();
    setOpen(next);
  }

  // Back to an empty form; a ticket request stays selected for the next note.
  function sendAnother() {
    setSent(false);
    setError(null);
    setAreaPick(null);
    requestAnimationFrame(() =>
      document
        .getElementById("feedback-category")
        ?.focus({ preventScroll: true }),
    );
  }

  // A ticket comment needs no category; general feedback still does.
  const categoryRequired = !ticket;
  const canSend =
    !sending && !!message.trim() && (!categoryRequired || category !== "");

  async function send() {
    const text = message.trim();
    if (!canSend) return;
    setSending(true);
    setError(null);
    const onTicket = ticket?.selected;
    const body: FeedbackRequest = {
      message: text,
      pageUrl: window.location.href.slice(0, 2000),
      userAgent: navigator.userAgent.slice(0, 500),
      bandId,
      ...(category ? { category } : {}),
      // A ticket takes the place of the area: it already says what this is about.
      ...(onTicket
        ? { ticket: onTicket, buildSha: ticketBuildSha(BUILD_SHA) }
        : { area }),
    };
    const submission = submissionFor(onTicket, text);
    try {
      await deliverFeedback(
        submission,
        (submissionId, retry) =>
          api("/feedback", {
            method: "POST",
            body: { ...body, submissionId, retry },
          }),
        { onRetry: () => setRetrying(true) },
      );
      if (onTicket) {
        addSentTicketNote({
          issue: onTicket,
          submissionId: submission.id,
          note: text,
        });
      }
      draft = "";
      setMessage("");
      setCategory("");
      setSentOnTicket(!!onTicket);
      setSent(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSending(false);
      setRetrying(false);
    }
  }

  return (
    <>
      <button
        type="button"
        aria-label="Send feedback"
        {...feedbackOpenerProps}
        ref={openerRef}
        onClick={openSheet}
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        <MessageSquarePlus className="size-5" />
      </button>
      {canPortal
        ? createPortal(
            <FeedbackFrame open={open} onOpenChange={changeOpen}>
              <p className="mb-3 text-sm text-muted-foreground">
                Tell us about a bug, a rough edge, or something missing.
              </p>
              {sent ? (
                <>
                  <p
                    role="status"
                    data-testid="feedback-sent"
                    className="text-sm"
                  >
                    {sentOnTicket
                      ? "Thanks! Your feedback was added to the ticket."
                      : "Thanks! Your feedback was sent."}
                  </p>
                  <div className="mt-4 grid gap-2">
                    <Button
                      size="lg"
                      autoFocus
                      data-testid="feedback-done"
                      onClick={() => changeOpen(false)}
                    >
                      Done
                    </Button>
                    <Button
                      size="lg"
                      variant="outline"
                      data-testid="feedback-another"
                      onClick={sendAnother}
                    >
                      Send another
                    </Button>
                  </div>
                </>
              ) : (
                <form
                  className="grid gap-3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <Label htmlFor="feedback-category">
                    {categoryRequired ? "Category" : "Category (optional)"}
                  </Label>
                  <NativeSelect
                    id="feedback-category"
                    value={category}
                    required={categoryRequired}
                    disabled={sending}
                    onChange={(e) =>
                      setCategory(e.target.value as FeedbackCategory | "")
                    }
                  >
                    <option value="" disabled={categoryRequired}>
                      {categoryRequired ? "Select a category" : "No category"}
                    </option>
                    {FEEDBACK_CATEGORIES.map((c) => (
                      <option key={c.value} value={c.value}>
                        {c.label}
                      </option>
                    ))}
                  </NativeSelect>
                  {ticket ? (
                    <TicketField ticket={ticket} disabled={sending} />
                  ) : (
                    <>
                      <Label htmlFor="feedback-area">Area</Label>
                      <NativeSelect
                        id="feedback-area"
                        value={area}
                        disabled={sending}
                        onChange={(e) => setAreaPick(e.target.value)}
                      >
                        {[...NAV_TABS.map((t) => t.label), "Other", "N/A"].map(
                          (a) => (
                            <option key={a} value={a}>
                              {a}
                            </option>
                          ),
                        )}
                      </NativeSelect>
                    </>
                  )}
                  <Label htmlFor="feedback-message">Message</Label>
                  <Textarea
                    id="feedback-message"
                    value={message}
                    maxLength={FEEDBACK_MESSAGE_MAX}
                    disabled={sending}
                    onChange={(e) => {
                      draft = e.target.value;
                      setMessage(draft);
                    }}
                    onKeyDown={(e) => {
                      if (e.nativeEvent.isComposing || e.repeat) return;
                      if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                        e.preventDefault();
                        void send();
                      }
                    }}
                    onFocus={(e) => {
                      const el = e.currentTarget;
                      setTimeout(
                        () => el.scrollIntoView({ block: "center" }),
                        300,
                      );
                    }}
                    placeholder="What happened, or what would help?"
                  />
                  {message.length > COUNTER_THRESHOLD ? (
                    <p
                      data-testid="feedback-counter"
                      aria-live="polite"
                      className={cn(
                        "text-right text-xs",
                        message.length >= FEEDBACK_MESSAGE_MAX
                          ? "text-destructive"
                          : "text-muted-foreground",
                      )}
                    >
                      {message.length} / {FEEDBACK_MESSAGE_MAX}
                    </p>
                  ) : null}
                  {retrying ? (
                    <p
                      role="status"
                      data-testid="feedback-retrying"
                      className="text-sm text-muted-foreground"
                    >
                      Cannot reach the server, it may be restarting. Retrying...
                    </p>
                  ) : null}
                  {error ? (
                    <p role="alert" className="text-sm text-destructive">
                      {error}
                    </p>
                  ) : null}
                  <Button type="submit" size="lg" disabled={!canSend}>
                    {sending ? "Sending..." : "Send"}
                  </Button>
                </form>
              )}
              {keyboardGap > 0 ? (
                <div aria-hidden style={{ height: keyboardGap }} />
              ) : null}
            </FeedbackFrame>,
            document.body,
          )
        : null}
    </>
  );
}

function TicketField({
  ticket,
  disabled,
}: {
  ticket: TicketRequest;
  disabled: boolean;
}) {
  const current =
    ticket.issues.find((i) => i.number === ticket.selected) ??
    ticket.issues[0]!;
  return (
    <div className="grid min-w-0 gap-3" data-testid="feedback-ticket">
      <Label
        htmlFor={ticket.issues.length > 1 ? "feedback-ticket-issue" : undefined}
      >
        Ticket
      </Label>
      <div className="flex min-w-0 items-center gap-2 rounded-md border bg-muted/50 px-3 py-2 text-sm">
        <span className="min-w-0 flex-1 break-words">
          On #{current.number} {current.title}
        </span>
        <button
          type="button"
          aria-label="Remove ticket"
          disabled={disabled}
          onClick={clearTicketFeedback}
          className="flex size-8 shrink-0 items-center justify-center rounded-full text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <X className="size-4" />
        </button>
      </div>
      {ticket.issues.length > 1 ? (
        <NativeSelect
          id="feedback-ticket-issue"
          value={ticket.selected}
          disabled={disabled}
          onChange={(e) => selectTicketIssue(Number(e.target.value))}
        >
          {ticket.issues.map((i) => (
            <option key={i.number} value={i.number}>
              #{i.number} {i.title}
            </option>
          ))}
        </NativeSelect>
      ) : null}
    </div>
  );
}
