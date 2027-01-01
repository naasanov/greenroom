import { songs, type Database } from "@greenroom/db";
import type { APIRequestContext } from "@playwright/test";
import { inArray } from "drizzle-orm";
import { expect } from "../src/fixtures.js";

/** Connects the signed-in person with a token the fake accepts. */
export async function connectAppleMusic(api: APIRequestContext): Promise<void> {
  const res = await api.put("/integrations/apple-music", {
    data: { userToken: "fake-music-user-spec" },
  });
  expect(res.status()).toBe(204);
}

/** Catalog entries that match these seeded songs, in the order asked for. */
export async function catalog(db: Database, songIds: string[]) {
  const rows = await db.select().from(songs).where(inArray(songs.id, songIds));
  return songIds.map((songId) => {
    const row = rows.find((r) => r.id === songId)!;
    return {
      id: `am-${songId}`.replace(/\D/g, ""),
      name: row.title,
      artistName: row.artist ?? "Unknown",
      durationMs: row.durationSeconds ? row.durationSeconds * 1000 : null,
    };
  });
}
