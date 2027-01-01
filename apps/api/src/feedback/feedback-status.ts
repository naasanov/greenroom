import {
  STAGING_APPROVAL_MARKER,
  STAGING_CHECKLIST_MARKER,
  STAGING_FEEDBACK_MARKER,
  type FeedbackStatus,
} from "@greenroom/shared";
import type { GithubReaction } from "../integrations/github/github.adapter.js";

const SUBMISSION_ID_RE = /^<!-- greenroom-feedback-id:([0-9a-f-]{36}) -->$/;

/** The pipeline's GitHub login (STAGING_PIPELINE_GITHUB_LOGIN); null when unset. */
export function pipelineLogin(): string | null {
  return process.env.STAGING_PIPELINE_GITHUB_LOGIN?.trim() || null;
}

/**
 * Status from the pipeline login's reactions: rocket beats eyes beats none.
 * Reactions from any other login, and every reaction without a login, count for nothing.
 */
export function statusFromReactions(
  reactions: readonly GithubReaction[],
  login: string | null,
): FeedbackStatus {
  if (!login) return "none";
  const mine = new Set(
    reactions
      .filter((r) => r.login.toLowerCase() === login.toLowerCase())
      .map((r) => r.content),
  );
  if (mine.has("rocket")) return "rocket";
  return mine.has("eyes") ? "eyes" : "none";
}

/**
 * Checklist status: the note statuses, plus `tested` when the pipeline has set
 * `rocket` and the app login has added `+1` (tested beats rocket).
 */
export function checklistStatus(
  reactions: readonly GithubReaction[],
  pipeline: string | null,
  app: string,
): FeedbackStatus {
  const status = statusFromReactions(reactions, pipeline);
  const tested = reactions.some(
    (r) => r.content === "+1" && r.login.toLowerCase() === app.toLowerCase(),
  );
  return status === "rocket" && tested ? "tested" : status;
}

export interface ParsedFeedbackComment {
  note: string;
  submissionId: string | null;
}

const unescapeNote = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const quotedText = (lines: string[]) =>
  lines
    .filter((l) => l.startsWith(">"))
    .map((l) => unescapeNote(l.replace(/^> ?/, "")))
    .join("\n");

/** The item text of a test checklist comment, or null for any other comment. */
export function parseChecklistComment(body: string): string | null {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  return lines[0] === STAGING_CHECKLIST_MARKER ? quotedText(lines) : null;
}

const APPROVAL_BUILD_RE = /^- Build: `([0-9a-f]{7,40})`$/;

/** The approved head sha of a prod approval comment, or null for any other comment. */
export function parseApprovalComment(body: string): string | null {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0] !== STAGING_APPROVAL_MARKER) return null;
  const sha = lines.map((l) => APPROVAL_BUILD_RE.exec(l)?.[1]).find(Boolean);
  return sha ?? null;
}

/** The note and submission id of a ticket feedback comment, or null for any other comment. */
export function parseStagingFeedbackComment(
  body: string,
): ParsedFeedbackComment | null {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0] !== STAGING_FEEDBACK_MARKER) return null;
  const id = lines.map((l) => SUBMISSION_ID_RE.exec(l)?.[1]).find(Boolean);
  return { note: quotedText(lines), submissionId: id ?? null };
}
