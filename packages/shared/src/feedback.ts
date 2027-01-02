import { z } from "zod";
import { UUID_TAIL } from "./gig-path.js";

export const FEEDBACK_ERROR_CODES = {
  notConfigured: "FEEDBACK_NOT_CONFIGURED",
  rateLimited: "FEEDBACK_RATE_LIMITED",
  /** 403: ticket feedback is only for the staging owner. */
  ticketNotAllowed: "FEEDBACK_TICKET_NOT_ALLOWED",
  /** 409: the ticket is missing, a PR, or not labelled factory:in-staging. */
  ticketNotStaged: "FEEDBACK_TICKET_NOT_STAGED",
} as const;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .optional()
    .transform((v) => (v ? v : undefined));

export const FEEDBACK_CATEGORIES = [
  { value: "bug", label: "Bug" },
  { value: "feature", label: "Feature Request" },
  { value: "ui", label: "UI" },
] as const;
export type FeedbackCategory = (typeof FEEDBACK_CATEGORIES)[number]["value"];

/** GitHub rejects issue bodies longer than this many characters. */
export const GITHUB_ISSUE_BODY_MAX = 65536;

// Longest values the request can put in the details block.
export const FEEDBACK_DETAIL_MAX = {
  area: 60,
  pageUrl: 2000,
  userAgent: 500,
} as const;

export interface FeedbackBodyParts {
  message: string;
  /** users.id: only the app's database can match it to a person. */
  reporterId: string;
  category?: string;
  area?: string;
  pageUrl?: string;
  userAgent?: string;
  submissionId?: string;
}

/** Hidden line that identifies one submission, so a retry can find it. */
export const feedbackIdMarker = (submissionId: string) =>
  `<!-- greenroom-feedback-id:${submissionId} -->`;

/** Keeps a value on its own line, so it cannot forge another details line. */
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();

/** Query params whose values are ids, dates or tab keys, never names. */
const PAGE_PARAM_RE = /^(date|file|song|tab)=[\w-]*$/;

/**
 * Removes user-chosen names from a page address: the Files folder segment, the
 * gig title slug, every query param outside PAGE_PARAM_RE, and the hash.
 */
export function redactPageUrl(url: string): string {
  const [, path = "", query = ""] = /^([^?#]*)\??([^#]*)/.exec(url)!;
  const clean = path
    .replace(/\/files\/.+/i, "/files/[redacted]")
    .replace(
      /\/gigs\/([^/]+)/i,
      (_, segment: string) =>
        `/gigs/${UUID_TAIL.exec(segment)?.[0] ?? "[redacted]"}`,
    );
  const kept = query.split("&").filter((p) => PAGE_PARAM_RE.test(p));
  return kept.length ? `${clean}?${kept.join("&")}` : clean;
}

/**
 * GitHub issue body: the message followed by the details block. The repo is
 * public, so the block holds no name, email or band.
 */
export function buildFeedbackBody(p: FeedbackBodyParts): string {
  return [
    p.message,
    "",
    "---",
    `Reporter ID: ${p.reporterId}`,
    ...(p.category ? [`Category: ${p.category}`] : []),
    ...(p.area ? [`Area: ${oneLine(p.area)}`] : []),
    `Page: ${redactPageUrl(oneLine(p.pageUrl ?? "unknown"))}`,
    `User agent: ${oneLine(p.userAgent ?? "unknown")}`,
    ...(p.submissionId ? [feedbackIdMarker(p.submissionId)] : []),
  ].join("\n");
}

const longestCategoryLabel = Math.max(
  ...FEEDBACK_CATEGORIES.map((c) => c.label.length),
);

/** Characters the details block takes with every field at its maximum. */
export const FEEDBACK_BODY_OVERHEAD = buildFeedbackBody({
  message: "",
  reporterId: "x".repeat(36),
  category: "x".repeat(longestCategoryLabel),
  area: "x".repeat(FEEDBACK_DETAIL_MAX.area),
  pageUrl: "x".repeat(FEEDBACK_DETAIL_MAX.pageUrl),
  userAgent: "x".repeat(FEEDBACK_DETAIL_MAX.userAgent),
}).length;

const FEEDBACK_SAFETY_MARGIN = 1000;

/** Largest message that still fits a GitHub issue body, rounded down. */
export const FEEDBACK_MESSAGE_MAX =
  Math.floor(
    (GITHUB_ISSUE_BODY_MAX - FEEDBACK_BODY_OVERHEAD - FEEDBACK_SAFETY_MARGIN) /
      100,
  ) * 100;

const BUILD_SHA_RE = /^[0-9a-f]{7,40}$/;

/** Body of POST /feedback. A blank title is derived from the message. */
export const feedbackSchema = z.object({
  title: optionalText(120),
  message: z.string().trim().min(1).max(FEEDBACK_MESSAGE_MAX),
  pageUrl: optionalText(FEEDBACK_DETAIL_MAX.pageUrl),
  userAgent: optionalText(FEEDBACK_DETAIL_MAX.userAgent),
  // Unknown categories are dropped so older or odd callers still succeed.
  category: z
    .enum(FEEDBACK_CATEGORIES.map((c) => c.value) as [FeedbackCategory])
    .optional()
    .catch(undefined),
  // Whitespace runs (including newlines) collapse so area stays a single line.
  area: z
    .string()
    .transform((v) => v.replace(/\s+/g, " ").trim())
    .pipe(z.string().max(FEEDBACK_DETAIL_MAX.area))
    .optional()
    .transform((v) => (v ? v : undefined)),
  /** Issue number to comment on instead of opening an issue (staging owner only). */
  ticket: z.number().int().positive().optional(),
  /** Build SHA the page was served from; recorded in the ticket comment. */
  buildSha: z.string().regex(BUILD_SHA_RE).optional(),
  /** Same value on every attempt to send one note; the api posts it once. */
  submissionId: z.string().uuid().optional(),
  /** An earlier attempt with this submissionId may already have been posted. */
  retry: z.boolean().optional(),
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;
export type FeedbackRequest = z.input<typeof feedbackSchema>;

/** Response of POST /feedback. */
export interface FeedbackResult {
  ok: true;
}

export const STAGING_FEEDBACK_MARKER = "<!-- greenroom-staging-feedback v1 -->";

const COMMENT_FIELD_MAX = 500;
const COMMENT_TRUNCATED = "(truncated)";

const escapeNote = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function commentPage(pageUrl: string | undefined): string {
  let page = pageUrl ?? "";
  try {
    const u = new URL(page);
    page = u.pathname + u.search;
  } catch {
    // Not an absolute URL: keep the raw string.
  }
  page = redactPageUrl(page.replace(/[`\r\n<>]/g, ""));
  return page.slice(0, COMMENT_FIELD_MAX) || "unknown";
}

export interface StagingFeedbackCommentParts {
  note: string;
  pageUrl?: string;
  buildSha?: string | null;
  submissionId?: string;
}

function assembleComment(
  note: string,
  page: string,
  build: string,
  submissionId?: string,
): string {
  const quoted = escapeNote(note.replace(/\r\n?/g, "\n"))
    .split("\n")
    .map((l) => (l ? `> ${l}` : ">"));
  return [
    STAGING_FEEDBACK_MARKER,
    "**Staging feedback**",
    "",
    `- Page: \`${page}\``,
    `- Build: \`${build}\``,
    "",
    ...quoted,
    ...(submissionId ? ["", feedbackIdMarker(submissionId)] : []),
  ].join("\n");
}

/**
 * GitHub comment for ticket feedback. The note is HTML-escaped and quoted
 * line by line so it cannot forge the marker or the Page and Build fields.
 * A note too long for a GitHub comment is cut and flagged.
 */
export function buildStagingFeedbackComment(
  p: StagingFeedbackCommentParts,
): string {
  const page = commentPage(p.pageUrl);
  const build =
    p.buildSha && BUILD_SHA_RE.test(p.buildSha) ? p.buildSha : "unknown";
  const assemble = (note: string) =>
    assembleComment(note, page, build, p.submissionId);
  const full = assemble(p.note);
  if (full.length <= GITHUB_ISSUE_BODY_MAX) return full;
  let lo = 0;
  let hi = p.note.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const fits =
      assemble(`${p.note.slice(0, mid)}\n${COMMENT_TRUNCATED}`).length <=
      GITHUB_ISSUE_BODY_MAX;
    if (fits) lo = mid;
    else hi = mid - 1;
  }
  return assemble(`${p.note.slice(0, lo)}\n${COMMENT_TRUNCATED}`);
}
