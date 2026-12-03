import {
  Controller,
  HttpCode,
  NotFoundException,
  Post,
  Req,
  UnauthorizedException,
} from "@nestjs/common";
import { sessionCookieName, apiPublicUrl } from "../auth/auth.constants.js";
import { cookieOptions } from "../auth/session.service.js";
import { Public } from "../auth/decorators.js";
import { agentAccess } from "./agent.config.js";
import { AGENT_SESSION_TTL_MS } from "./agent.constants.js";
import { signAgentSession } from "./agent.credentials.js";
import type { AgentRequest } from "./agent.types.js";

export interface AgentSessionCookie {
  name: string;
  value: string;
  domain: string;
  path: string;
  expiresAt: string;
  httpOnly: true;
  secure: boolean;
  sameSite: "Lax";
}

// Public so the guard cannot answer 401 when access is off; the handler enforces 404 and bearer-only.
@Public()
@Controller("staging/agent")
export class AgentSessionController {
  /** Mints a one-hour browser session cookie value; the guard has verified the bearer token. */
  @Post("session")
  @HttpCode(201)
  mint(@Req() req: AgentRequest): AgentSessionCookie {
    const access = agentAccess();
    if (!access.enabled) throw new NotFoundException();
    if (req.agent?.via !== "bearer") throw new UnauthorizedException();
    const { value, expiresAt } = signAgentSession(access.token);
    const opts = cookieOptions(AGENT_SESSION_TTL_MS);
    return {
      name: sessionCookieName(),
      value,
      // Leading dot: Playwright then sends it to the web host and the api subdomain.
      domain: opts.domain
        ? `.${opts.domain.replace(/^\./, "")}`
        : new URL(apiPublicUrl()).hostname,
      path: "/",
      expiresAt: new Date(expiresAt).toISOString(),
      httpOnly: true,
      secure: opts.secure === true,
      sameSite: "Lax",
    };
  }
}
