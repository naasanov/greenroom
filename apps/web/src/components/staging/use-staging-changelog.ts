"use client";

import { useQuery } from "@tanstack/react-query";
import { stagingChangelogSchema } from "@greenroom/shared";
import { api } from "@/lib/api";
import { STAGING_ENABLED } from "./staging-flag";

const POLL_MS = 60_000;

/** Staging changelog, polled while the tab is visible. Disabled off staging. */
export function useStagingChangelog() {
  return useQuery({
    queryKey: ["staging", "changelog"],
    queryFn: () =>
      api("/staging/changelog", { schema: stagingChangelogSchema }),
    enabled: STAGING_ENABLED,
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    retry: false,
  });
}
