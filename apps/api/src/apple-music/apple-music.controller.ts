import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Put,
} from "@nestjs/common";
import {
  connectAppleMusicSchema,
  type AppleMusicDeveloperToken,
  type AppleMusicStatus,
  type ConnectAppleMusic,
  type User,
} from "@greenroom/shared";
import { CurrentUser } from "../auth/decorators.js";
import { ZodPipe } from "../common/zod.pipe.js";
import { AppleMusicConnectionsService } from "./apple-music-connections.service.js";

// Every route needs a session: none is marked public.
@Controller("integrations/apple-music")
export class AppleMusicController {
  constructor(private readonly connections: AppleMusicConnectionsService) {}

  @Get()
  status(@CurrentUser() user: User): Promise<AppleMusicStatus> {
    return this.connections.status(user.id);
  }

  @Get("developer-token")
  @Header("Cache-Control", "no-store")
  developerToken(): AppleMusicDeveloperToken {
    return this.connections.developerToken();
  }

  @Put()
  @HttpCode(204)
  async connect(
    @CurrentUser() user: User,
    @Body(new ZodPipe(connectAppleMusicSchema)) body: ConnectAppleMusic,
  ): Promise<void> {
    await this.connections.connect(user.id, body.userToken);
  }

  @Delete()
  @HttpCode(204)
  async disconnect(@CurrentUser() user: User): Promise<void> {
    await this.connections.disconnect(user.id);
  }
}
