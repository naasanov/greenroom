import { testingEnabled } from "../testing/testing.enabled.js";
import { isStaging } from "./staging.flag.js";

let testOverride: string[] | null = null;

/** Testing only: replaces the env owner list; ignored unless fakes are bound. */
export function setTicketOwnerOverride(ids: string[] | null): void {
  testOverride = testingEnabled() ? ids : null;
}

function ownerIds(): string[] {
  if (testOverride) return testOverride;
  return (process.env.STAGING_FEEDBACK_OWNER_IDS ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean);
}

/** True on staging for user ids listed in STAGING_FEEDBACK_OWNER_IDS. */
export function isTicketFeedbackOwner(userId: string): boolean {
  return isStaging() && ownerIds().includes(userId);
}
