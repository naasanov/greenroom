import { ForbiddenException, UnauthorizedException } from "@nestjs/common";
import { agentAccess } from "./agent.config.js";
import {
  AGENT_ROUTE_NOT_ALLOWED,
  AGENT_SESSION_PATH,
} from "./agent.constants.js";
import {
  hasBearer,
  isAgentSessionValue,
  verifyAgentSession,
  verifyBearer,
} from "./agent.credentials.js";
import { isAgentRouteAllowed } from "./agent-routes.js";
import type { AgentPrincipal, AgentRequest } from "./agent.types.js";

/**
 * Detects an agent credential. Returns the principal and user id, null when the
 * request has none, and throws 401 for a forged agent session cookie.
 */
export function detectAgent(
  req: AgentRequest,
  cookieName: string,
): { principal: AgentPrincipal; userId: string; bandId: string } | null {
  const access = agentAccess();
  const header = req.headers.authorization;
  if (
    access.enabled &&
    hasBearer(header) &&
    verifyBearer(header, access.token)
  ) {
    return {
      principal: { via: "bearer" },
      userId: access.userId,
      bandId: access.bandId,
    };
  }
  const cookie = (req.cookies as Record<string, string> | undefined)?.[
    cookieName
  ];
  if (typeof cookie === "string" && isAgentSessionValue(cookie)) {
    if (!access.enabled || !verifyAgentSession(cookie, access.token)) {
      throw new UnauthorizedException();
    }
    return {
      principal: { via: "session" },
      userId: access.userId,
      bandId: access.bandId,
    };
  }
  return null;
}

/** Refuses with 403 unless the agent request matches the allowlist (or is the bearer-only mint route). */
export function enforceAgentAllowlist(
  req: AgentRequest,
  principal: AgentPrincipal,
  bandId: string,
): void {
  const pattern = req.route?.path as unknown;
  const path = typeof pattern === "string" ? pattern : undefined;
  const isMint = req.method === "POST" && path === AGENT_SESSION_PATH;
  const allowed = isMint
    ? principal.via === "bearer"
    : isAgentRouteAllowed(
        {
          method: req.method,
          pattern: path,
          params: req.params as Record<string, unknown>,
          body: req.body as unknown,
        },
        bandId,
      );
  if (!allowed) {
    throw new ForbiddenException({
      code: AGENT_ROUTE_NOT_ALLOWED,
      message: "This route is not available to the staging agent",
    });
  }
}
