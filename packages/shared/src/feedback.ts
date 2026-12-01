import { z } from "zod";

export const FEEDBACK_ERROR_CODES = {
  notConfigured: "FEEDBACK_NOT_CONFIGURED",
  rateLimited: "FEEDBACK_RATE_LIMITED",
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

// Longest values the details block can hold. Display name is capped at 100
// on signup and edit but Google's profile.name is stored uncapped, so it
// gets a conservative bound; the rest are validated maxima.
export const FEEDBACK_DETAIL_MAX = {
  displayName: 500,
  email: 254,
  bandName: 100,
  area: 60,
  pageUrl: 2000,
  userAgent: 500,
} as const;

export interface FeedbackBodyParts {
  message: string;
  displayName: string;
  email: string;
  band: string | null;
  category?: string;
  area?: string;
  pageUrl?: string;
  userAgent?: string;
}

/** GitHub issue body: the message followed by the details block. */
export function buildFeedbackBody(p: FeedbackBodyParts): string {
  return [
    p.message,
    "",
    "---",
    `Reporter: ${p.displayName} (${p.email})`,
    `Band: ${p.band ?? "none"}`,
    ...(p.category ? [`Category: ${p.category}`] : []),
    ...(p.area ? [`Area: ${p.area}`] : []),
    `Page: ${p.pageUrl ?? "unknown"}`,
    `User agent: ${p.userAgent ?? "unknown"}`,
  ].join("\n");
}

const longestCategoryLabel = Math.max(
  ...FEEDBACK_CATEGORIES.map((c) => c.label.length),
);

/** Characters the details block takes with every field at its maximum. */
export const FEEDBACK_BODY_OVERHEAD = buildFeedbackBody({
  message: "",
  displayName: "x".repeat(FEEDBACK_DETAIL_MAX.displayName),
  email: "x".repeat(FEEDBACK_DETAIL_MAX.email),
  band: "x".repeat(FEEDBACK_DETAIL_MAX.bandName),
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

/** Body of POST /feedback. A blank title is derived from the message. */
export const feedbackSchema = z.object({
  title: optionalText(120),
  message: z.string().trim().min(1).max(FEEDBACK_MESSAGE_MAX),
  pageUrl: optionalText(FEEDBACK_DETAIL_MAX.pageUrl),
  userAgent: optionalText(FEEDBACK_DETAIL_MAX.userAgent),
  bandId: z.string().uuid().optional(),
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
});
export type FeedbackInput = z.infer<typeof feedbackSchema>;
export type FeedbackRequest = z.input<typeof feedbackSchema>;

/** Response of POST /feedback. */
export interface FeedbackResult {
  ok: true;
}
