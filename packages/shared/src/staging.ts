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
      issues: z.array(
        z.object({
          number: z.number().int(),
          title: z.string(),
          url: z.string(),
        }),
      ),
      commits: z.array(commitSchema),
    }),
  ),
  onMain: z.array(commitSchema),
  fetchedAt: z.string(),
});
export type StagingChangelog = z.infer<typeof stagingChangelogSchema>;

/** Response of GET /staging/build (staging only). */
export const stagingBuildSchema = z.object({
  sha: z.string().nullable(),
  stagedPrs: z.array(z.object({ number: z.number().int(), sha: z.string() })),
});
export type StagingBuild = z.infer<typeof stagingBuildSchema>;
