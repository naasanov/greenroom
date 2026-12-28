import { isSafeRelativePath } from "@greenroom/shared";

export interface TicketIssue {
  number: number;
  title: string;
}

export interface TicketRequest {
  issues: TicketIssue[];
  /** Issue number the feedback is about; one of `issues`. */
  selected: number;
}

// Module-scoped store: the changelog panel writes, the feedback widget reads.
let current: TicketRequest | null = null;
const listeners = new Set<() => void>();

function set(next: TicketRequest | null) {
  current = next;
  for (const l of listeners) l();
}

/** Asks the feedback widget to open with a ticket attached. */
export function requestTicketFeedback(req: TicketRequest) {
  if (req.issues.length === 0) return;
  const selected = req.issues.some((i) => i.number === req.selected)
    ? req.selected
    : req.issues[0]!.number;
  set({ issues: req.issues, selected });
}

export function selectTicketIssue(selected: number) {
  if (current?.issues.some((i) => i.number === selected)) {
    set({ ...current, selected });
  }
}

export function clearTicketFeedback() {
  if (current) set(null);
}

export function subscribeTicketFeedback(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getTicketFeedback(): TicketRequest | null {
  return current;
}

/** The first issue's open path that is a safe relative path, else null. */
export function pickOpenPath(
  issues: { openPath: string | null }[],
): string | null {
  for (const i of issues) {
    if (i.openPath && isSafeRelativePath(i.openPath)) return i.openPath;
  }
  return null;
}

/** The build SHA if it looks like a git SHA (so "dev" is dropped), else undefined. */
export function ticketBuildSha(sha: string): string | undefined {
  return /^[0-9a-f]{7,40}$/.test(sha) ? sha : undefined;
}

export interface SentTicketNote {
  issue: number;
  submissionId: string;
  note: string;
}

// Notes sent this session that the api has not listed yet; the panel shows them at once.
let sentNotes: readonly SentTicketNote[] = [];

/** Records a delivered ticket note so the changelog panel can show it immediately. */
export function addSentTicketNote(note: SentTicketNote) {
  sentNotes = [...sentNotes, note];
  for (const l of listeners) l();
}

/** Forgets sent notes the api now lists. */
export function forgetSentTicketNotes(listed: ReadonlySet<string | null>) {
  const kept = sentNotes.filter((n) => !listed.has(n.submissionId));
  if (kept.length === sentNotes.length) return;
  sentNotes = kept;
  for (const l of listeners) l();
}

export function getSentTicketNotes(): readonly SentTicketNote[] {
  return sentNotes;
}
