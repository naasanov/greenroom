import {
  BadGatewayException,
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { eq } from "drizzle-orm";
import { appleMusicConnections, type Database } from "@greenroom/db";
import {
  APPLE_MUSIC_ERROR_CODES,
  type AppleMusicDeveloperToken,
  type AppleMusicStatus,
} from "@greenroom/shared";
import { webUrl } from "../auth/auth.constants.js";
import { clock } from "../clock/clock.js";
import { decryptToken, encryptToken } from "../common/token-crypto.js";
import { DRIZZLE } from "../db/db.constants.js";
import {
  APPLE_MUSIC,
  AppleMusicTokenRejectedError,
  type AppleMusicAdapter,
} from "../integrations/index.js";

@Injectable()
export class AppleMusicConnectionsService {
  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(APPLE_MUSIC) private readonly appleMusic: AppleMusicAdapter,
  ) {}

  async status(userId: string): Promise<AppleMusicStatus> {
    const available = this.appleMusic.configured();
    return {
      available,
      connected: available && !!(await this.find(userId)),
      fake: process.env.INTEGRATIONS_MODE === "fake",
    };
  }

  developerToken(): AppleMusicDeveloperToken {
    const token = this.appleMusic.browserToken(new URL(webUrl()).origin);
    if (!token) throw this.unavailable();
    return { token };
  }

  /** Stores the token MusicKit gave the browser, once Apple has accepted it. */
  async connect(userId: string, userToken: string): Promise<void> {
    if (!this.appleMusic.configured()) throw this.unavailable();
    const result = await this.appleMusic
      .storefront(userToken)
      .catch((err: unknown) => {
        if (!(err instanceof AppleMusicTokenRejectedError)) throw err;
        throw new BadGatewayException("Apple Music is not answering right now");
      });
    if (result.status !== "ok") {
      throw new BadRequestException({
        code: APPLE_MUSIC_ERROR_CODES.connectFailed,
        message: "Apple Music did not accept that sign-in",
      });
    }
    const values = {
      userTokenEncrypted: encryptToken(userToken),
      storefront: result.storefront,
    };
    await this.db
      .insert(appleMusicConnections)
      .values({ userId, ...values })
      .onConflictDoUpdate({
        target: appleMusicConnections.userId,
        set: { ...values, updatedAt: clock.date() },
      });
  }

  /** Apple offers no server-side revoke, so disconnecting deletes the stored token. */
  async disconnect(userId: string): Promise<void> {
    await this.db
      .delete(appleMusicConnections)
      .where(eq(appleMusicConnections.userId, userId));
  }

  private unavailable(): NotFoundException {
    return new NotFoundException({
      code: APPLE_MUSIC_ERROR_CODES.unavailable,
      message: "Apple Music is not available",
    });
  }

  private async find(userId: string) {
    const [row] = await this.db
      .select()
      .from(appleMusicConnections)
      .where(eq(appleMusicConnections.userId, userId));
    return row;
  }
}
