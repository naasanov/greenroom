import type { Request } from "express";
import type { User } from "@greenroom/shared";

/** How the request authenticated as the agent; unset for normal users. */
export interface AgentPrincipal {
  via: "bearer" | "session";
}

export type AgentRequest = Request & { user?: User; agent?: AgentPrincipal };
