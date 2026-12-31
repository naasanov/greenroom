import { z } from "zod";

export const STAGING_ERROR_CODES = {
  notConfigured: "STAGING_NOT_CONFIGURED",
} as const;

const commitSchema = z.object({
  sha: z.string(),
  summary: z.string(),
  authoredAt: z.string(),
});

/** Response of GET /staging/changelog (staging only). */
export const stagingChangelogSchema = z.object({
  liveKey: z.string(),
  /** True while a staging deploy is running or about to start. */
  deploying: z.boolean(),
  liveMainSha: z.string().nullable(),
  groups: z.array(
    z.object({
      pr: z.object({
        number: z.number().int(),
        title: z.string(),
        url: z.string(),
        headSha: z.string(),
      }),
      /** live: this head is on staging; updating: its deploy is queued or running. */
      status: z.enum(["live", "updating", "off"]).default("live"),
      /** The `staging` status text when `status` is off. */
      statusReason: z.string().nullable().default(null),
      issues: z.array(
        z.object({
          number: z.number().int(),
          title: z.string(),
          url: z.string(),
          /** Ticket slug from the issue's `slug:<name>` label, or null. */
          slug: z.string().nullable().default(null),
          /** Same-origin relative deep link from the issue body, or null. */
          openPath: z.string().nullable(),
        }),
      ),
      commits: z.array(commitSchema),
    }),
  ),
  onMain: z.array(commitSchema),
  /** Per user, filled outside the shared cache: may this user send ticket feedback. */
  ticketFeedback: z.boolean(),
  fetchedAt: z.string(),
});
export type StagingChangelog = z.infer<typeof stagingChangelogSchema>;
/** The changelog as read from GitHub and cached, before per-user fields. */
export type StagingChangelogData = Omit<StagingChangelog, "ticketFeedback">;

/** Response of GET /staging/build (staging only). */
export const stagingBuildSchema = z.object({
  sha: z.string().nullable(),
  stagedPrs: z.array(z.object({ number: z.number().int(), sha: z.string() })),
});
export type StagingBuild = z.infer<typeof stagingBuildSchema>;

/** First line of a test checklist comment; the item text follows as HTML-escaped `> `-quoted lines. */
export const STAGING_CHECKLIST_MARKER =
  "<!-- greenroom-staging-checklist v1 -->";

/** Status of one feedback note; the contract lives in apps/api/src/feedback/README.md. */
export const FEEDBACK_STATUSES = ["none", "eyes", "rocket", "tested"] as const;
export type FeedbackStatus = (typeof FEEDBACK_STATUSES)[number];

export const FEEDBACK_STATUS_LABELS: Record<FeedbackStatus, string> = {
  none: "Not seen yet",
  eyes: "Picked up",
  rocket: "Fix live on staging",
  tested: "Tested",
};

/** First line of a prod approval comment; the contract lives in apps/api/src/feedback/README.md. */
export const STAGING_APPROVAL_MARKER = "<!-- greenroom-staging-approval v1 -->";

/** Body of an approval comment; `headSha` is the approved PR head. */
export function buildStagingApprovalComment(
  headSha: string,
  stagingSha?: string | null,
): string {
  return [
    STAGING_APPROVAL_MARKER,
    "**Approved for prod**",
    "",
    `- Build: \`${headSha}\``,
    ...(stagingSha ? [`- Staging build: \`${stagingSha}\``] : []),
  ].join("\n");
}

/** Body of POST /feedback/tickets/:issue/approval: the PR head the client is showing. */
export const stagingApprovalSchema = z.object({
  headSha: z.string().regex(/^[0-9a-f]{7,40}$/),
});
export type StagingApprovalInput = z.infer<typeof stagingApprovalSchema>;

export const APPROVAL_STATUS_LABELS: Record<FeedbackStatus, string> = {
  none: "Approved, not seen yet",
  eyes: "Approval picked up",
  rocket: "Live on prod",
  tested: "Live on prod",
};

/** Response of GET /feedback/status: the marked notes, checklist items and approvals on every staged issue. */
export const ticketNotesSchema = z.object({
  notes: z.array(
    z.object({
      /** GitHub comment id. */
      id: z.number().int(),
      issue: z.number().int(),
      /** The `greenroom-feedback-id` marker's value, or null. */
      submissionId: z.string().nullable(),
      note: z.string(),
      status: z.enum(FEEDBACK_STATUSES),
    }),
  ),
  /** Test checklist items written by the pipeline; `tested` once the app login reacted. */
  checklist: z.array(
    z.object({
      /** GitHub comment id. */
      id: z.number().int(),
      issue: z.number().int(),
      text: z.string(),
      status: z.enum(FEEDBACK_STATUSES),
    }),
  ),
  /** Prod approvals of the current head of a staged PR; `rocket` means live on prod. */
  approvals: z.array(
    z.object({
      /** GitHub comment id. */
      id: z.number().int(),
      issue: z.number().int(),
      sha: z.string(),
      status: z.enum(FEEDBACK_STATUSES),
    }),
  ),
});
export type TicketNotes = z.infer<typeof ticketNotesSchema>;
