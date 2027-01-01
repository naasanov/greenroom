import { Inject, Injectable } from "@nestjs/common";
import { eq } from "drizzle-orm";
import { bands, type Database } from "@greenroom/db";
import { DRIZZLE } from "../db/db.constants.js";

/**
 * Whether a band gets lookups on Ultimate Guitar, Songsterr and, from a Spotify link, MusicLink.
 * Every such path asks here, per request.
 */
@Injectable()
export class ThirdPartyLookupsService {
  constructor(@Inject(DRIZZLE) private readonly db: Database) {}

  async allowed(bandId: string): Promise<boolean> {
    const [band] = await this.db
      .select({ allowed: bands.thirdPartyLookups })
      .from(bands)
      .where(eq(bands.id, bandId))
      .limit(1);
    return band?.allowed ?? false;
  }
}
