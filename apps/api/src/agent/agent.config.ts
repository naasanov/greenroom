import { isStaging } from "../staging/staging.flag.js";
import { testingEnabled } from "../testing/testing.enabled.js";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const MIN_AGENT_TOKEN_LENGTH = 32;

interface AgentOverride {
  bandId: string | null;
  userId: string | null;
}

// Set only through the testing controller, which exists only when testingEnabled().
let override: AgentOverride | null = null;

/** Points the agent at another band and user; null clears. Ignored unless testing is enabled. */
export function setAgentTestOverride(value: AgentOverride | null): void {
  override = testingEnabled() ? value : null;
}

const asUuid = (v: string | null | undefined): string | null =>
  v && UUID_RE.test(v) ? v.toLowerCase() : null;

const rawBandId = (): string | null =>
  asUuid(
    (testingEnabled() ? override?.bandId : null) ??
      process.env.STAGING_AGENT_BAND_ID,
  );

const rawUserId = (): string | null =>
  asUuid(
    (testingEnabled() ? override?.userId : null) ??
      process.env.STAGING_AGENT_USER_ID,
  );

/** The Agent test band id on staging, whether or not the token is set. */
export function agentBandId(): string | null {
  return isStaging() ? rawBandId() : null;
}

/** True only for the Agent test band on staging (used to suppress outbound email). */
export function isAgentTestBand(bandId: string): boolean {
  const id = agentBandId();
  return id !== null && bandId.toLowerCase() === id;
}

export type AgentAccess =
  | { enabled: true; bandId: string; userId: string; token: string }
  | { enabled: false; reason: string };

/** Resolves the agent settings at call time; the disabled reason never contains the token. */
export function agentAccess(): AgentAccess {
  if (!isStaging()) return { enabled: false, reason: "STAGING is not set" };
  const token = process.env.STAGING_AGENT_TOKEN ?? "";
  if (!token)
    return { enabled: false, reason: "STAGING_AGENT_TOKEN is not set" };
  if (token.length < MIN_AGENT_TOKEN_LENGTH)
    return { enabled: false, reason: "STAGING_AGENT_TOKEN is too short" };
  const bandId = rawBandId();
  if (!bandId)
    return { enabled: false, reason: "STAGING_AGENT_BAND_ID is not a uuid" };
  const userId = rawUserId();
  if (!userId)
    return { enabled: false, reason: "STAGING_AGENT_USER_ID is not a uuid" };
  return { enabled: true, bandId, userId, token };
}

export const isAgentAccessEnabled = (): boolean => agentAccess().enabled;
