import {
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

export interface ParsedFeedbackComment {
  note: string;
  submissionId: string | null;
}

const unescapeNote = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The note and submission id of a ticket feedback comment, or null for any other comment. */
export function parseStagingFeedbackComment(
  body: string,
): ParsedFeedbackComment | null {
  const lines = body.replace(/\r\n?/g, "\n").split("\n");
  if (lines[0] !== STAGING_FEEDBACK_MARKER) return null;
  const quoted = lines
    .filter((l) => l.startsWith(">"))
    .map((l) => unescapeNote(l.replace(/^> ?/, "")));
  const id = lines.map((l) => SUBMISSION_ID_RE.exec(l)?.[1]).find(Boolean);
  return { note: quoted.join("\n"), submissionId: id ?? null };
}
