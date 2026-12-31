import { createHash } from "node:crypto";
import {
  Inject,
  Injectable,
  Logger,
  type OnModuleDestroy,
} from "@nestjs/common";
import { eq } from "drizzle-orm";
import { songsterrToken, type Database } from "@greenroom/db";
import { decryptToken, encryptToken } from "../common/token-crypto.js";
import { clock } from "../clock/clock.js";
import { DRIZZLE } from "../db/db.constants.js";
import {
  SONGSTERR,
  SongsterrInvalidGrantError,
  type SongsterrAdapter,
  type SongsterrTokens,
} from "../integrations/index.js";
import type { SongsterrConfig } from "./songsterr.config.js";

const ROW_ID = 1;
const EXPIRY_SKEW_MS = 60_000;

const log = new Logger("SongsterrToken");

const fingerprint = (token: string): string =>
  createHash("sha256").update(token).digest("hex");

/**
 * Hands out access tokens. The refresh token works once, so every refresh runs under a row
 * lock and commits the replacement in that transaction before the new access token is used.
 */
@Injectable()
export class SongsterrTokenService implements OnModuleDestroy {
  private readonly pending = new Map<string, Promise<string | null>>();

  constructor(
    @Inject(DRIZZLE) private readonly db: Database,
    @Inject(SONGSTERR) private readonly songsterr: SongsterrAdapter,
  ) {}

  /** Null when the sign-in is dead. `rejected` is an access token the server refused. */
  accessToken(
    config: SongsterrConfig,
    rejected?: string,
  ): Promise<string | null> {
    const key = `${fingerprint(config.refreshToken)}:${rejected ?? ""}`;
    let running = this.pending.get(key);
    if (!running) {
      running = this.locked(config, rejected).finally(() =>
        this.pending.delete(key),
      );
      this.pending.set(key, running);
    }
    return running;
  }

  /** Shutdown waits for a refresh in flight, so its rotated token is stored. */
  async onModuleDestroy(): Promise<void> {
    await Promise.allSettled([...this.pending.values()]);
  }

  private async locked(
    config: SongsterrConfig,
    rejected: string | undefined,
  ): Promise<string | null> {
    const configured = fingerprint(config.refreshToken);
    const signIn = () => ({
      clientId: config.clientId,
      refreshTokenEncrypted: encryptToken(config.refreshToken),
      accessTokenEncrypted: null,
      accessTokenExpiresAt: null,
      deadAt: null,
    });
    // A failed refresh is returned, not thrown, so the seeding above it still commits.
    const outcome = await this.db.transaction(async (tx) => {
      await tx
        .insert(songsterrToken)
        .values({ id: ROW_ID, ...signIn(), seenFingerprints: [configured] })
        .onConflictDoNothing();
      let [row] = await tx
        .select()
        .from(songsterrToken)
        .where(eq(songsterrToken.id, ROW_ID))
        .for("update");

      // Only a value never seen is a new sign-in; an older machine's secret is ignored.
      if (!row!.seenFingerprints.includes(configured)) {
        [row] = await tx
          .update(songsterrToken)
          .set({
            ...signIn(),
            seenFingerprints: [...row!.seenFingerprints, configured],
          })
          .where(eq(songsterrToken.id, ROW_ID))
          .returning();
      }
      if (row!.deadAt) return { token: null };

      const expires = row!.accessTokenExpiresAt?.getTime() ?? 0;
      if (row!.accessTokenEncrypted && expires - EXPIRY_SKEW_MS > clock.now()) {
        const stored = decryptToken(row!.accessTokenEncrypted);
        if (stored !== rejected) return { token: stored };
      }

      let tokens: SongsterrTokens;
      try {
        tokens = await this.songsterr.refresh({
          tokenEndpoint: config.tokenEndpoint,
          clientId: row!.clientId,
          refreshToken: decryptToken(row!.refreshTokenEncrypted),
        });
      } catch (error) {
        if (!(error instanceof SongsterrInvalidGrantError)) return { error };
        log.warn("refresh token not accepted; a new sign-in is needed");
        await tx
          .update(songsterrToken)
          .set({ deadAt: clock.date() })
          .where(eq(songsterrToken.id, ROW_ID));
        return { token: null };
      }
      await tx
        .update(songsterrToken)
        .set({
          accessTokenEncrypted: encryptToken(tokens.accessToken),
          accessTokenExpiresAt: new Date(
            clock.now() + tokens.expiresInSeconds * 1000,
          ),
          ...(tokens.refreshToken
            ? { refreshTokenEncrypted: encryptToken(tokens.refreshToken) }
            : {}),
        })
        .where(eq(songsterrToken.id, ROW_ID));
      return { token: tokens.accessToken };
    });
    if ("error" in outcome) throw outcome.error;
    return outcome.token;
  }
}
