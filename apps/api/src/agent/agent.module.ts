import { Logger, Module, type OnModuleInit } from "@nestjs/common";
import { agentAccess } from "./agent.config.js";
import { AgentSessionController } from "./agent-session.controller.js";

@Module({ controllers: [AgentSessionController] })
export class AgentModule implements OnModuleInit {
  onModuleInit(): void {
    const access = agentAccess();
    new Logger("Agent").log(
      access.enabled
        ? `Agent access enabled for band ${access.bandId}`
        : `Agent access disabled (${access.reason})`,
    );
  }
}
