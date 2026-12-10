import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import {
  AGENT_SESSION_PREFIX,
  AGENT_SESSION_TTL_MS,
} from "./agent.constants.js";
import { clock } from "../clock/clock.js";

const sha256 = (v: string): Buffer => createHash("sha256").update(v).digest();

/** Constant-time check of an Authorization header against the agent token. */
export function verifyBearer(
  header: string | undefined,
  token: string,
): boolean {
  const m = /^Bearer\s+(\S+)$/i.exec(header ?? "");
  if (!m) return false;
  return timingSafeEqual(sha256(m[1]!), sha256(token));
}

export const hasBearer = (header: string | undefined): boolean =>
  /^Bearer\s+\S+$/i.test(header ?? "");

const sign = (token: string, expMs: number, nonce: string): string =>
  // Keyed by a hash of the token, so a leaked cookie does not test token guesses directly.
  createHmac("sha256", sha256(`agent-session-key|${token}`))
    .update(`agent-session|v1|${expMs}|${nonce}`)
    .digest("base64url");

export const isAgentSessionValue = (value: string): boolean =>
  value.startsWith(`${AGENT_SESSION_PREFIX}.`);

/** Mints a session value that expires exactly one hour after `now`. */
export function signAgentSession(
  token: string,
  now = clock.now(),
): { value: string; expiresAt: number } {
  const expiresAt = now + AGENT_SESSION_TTL_MS;
  const nonce = randomBytes(16).toString("base64url");
  return {
    value: `${AGENT_SESSION_PREFIX}.${expiresAt}.${nonce}.${sign(token, expiresAt, nonce)}`,
    expiresAt,
  };
}

/** True when the value is signed with this token and expires within the next hour. */
export function verifyAgentSession(
  value: string,
  token: string,
  now = clock.now(),
): boolean {
  const parts = value.split(".");
  if (parts.length !== 4 || parts[0] !== AGENT_SESSION_PREFIX) return false;
  const [, exp, nonce, sig] = parts as [string, string, string, string];
  if (!/^\d{1,15}$/.test(exp) || !nonce || !sig) return false;
  const expMs = Number(exp);
  if (expMs <= now || expMs > now + AGENT_SESSION_TTL_MS) return false;
  const want = Buffer.from(sign(token, expMs, nonce));
  const got = Buffer.from(sig);
  return want.length === got.length && timingSafeEqual(want, got);
}
