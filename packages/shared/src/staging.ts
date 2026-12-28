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
