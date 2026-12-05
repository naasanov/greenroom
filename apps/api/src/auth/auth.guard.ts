import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { IS_PUBLIC_KEY, sessionCookieName } from "./auth.constants.js";
import { SessionService } from "./session.service.js";
import { detectAgent, enforceAgentAllowlist } from "../agent/agent.guard.js";
import type { AgentRequest } from "../agent/agent.types.js";

@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly sessions: SessionService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<AgentRequest>();
    // Agent credentials are checked before the @Public short-circuit so they never gain extra routes.
    const agent = detectAgent(req, sessionCookieName());
    if (agent) {
      enforceAgentAllowlist(req, agent.principal, agent.bandId);
      const user = await this.sessions.userById(agent.userId);
      if (!user) throw new UnauthorizedException();
      req.user =
        user.lastBandId === agent.bandId ? user : { ...user, lastBandId: null };
      req.agent = agent.principal;
      return true;
    }
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      ctx.getHandler(),
      ctx.getClass(),
    ]);
    if (isPublic) return true;
    const token = (req.cookies as Record<string, string> | undefined)?.[
      sessionCookieName()
    ];
    const user = token ? await this.sessions.resolve(token) : null;
    if (!user) throw new UnauthorizedException();
    req.user = user;
    return true;
  }
}
