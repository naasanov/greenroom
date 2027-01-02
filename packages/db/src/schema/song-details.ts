import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { tstz } from "./helpers.js";
import { songs } from "./music.js";

/** Values a provider gave that a song still holds; a field without a key counts as hand-edited. */
export interface FetchedSongDetails {
  title?: string | null;
  artist?: string | null;
  durationSeconds?: number | null;
  imageUrl?: string | null;
}

export const songFetchedDetails = pgTable(
  "song_fetched_details",
  {
    songId: uuid("song_id")
      .notNull()
      .references(() => songs.id, { onDelete: "cascade" }),
    provider: text("provider").$type<"spotify" | "youtube">().notNull(),
    /** Spotify track id or YouTube video id the values came from. */
    externalId: text("external_id").notNull(),
    details: jsonb("details").$type<FetchedSongDetails>().notNull(),
    /** Last time the provider gave these values; null until the song is first compared. */
    fetchedAt: tstz("fetched_at"),
    /** Orders the refresh queue. */
    checkedAt: tstz("checked_at").notNull().defaultNow(),
    /** The provider no longer lists the track or video. */
    missing: boolean("missing").notNull().default(false),
  },
  (t) => [
    primaryKey({ columns: [t.songId, t.provider] }),
    index("song_fetched_details_due_idx").on(t.provider, t.checkedAt),
  ],
);

/** Backoff after provider errors, shared by every API instance. */
export const songRefreshPauses = pgTable("song_refresh_pauses", {
  provider: text("provider").$type<"spotify" | "youtube">().primaryKey(),
  pausedUntil: tstz("paused_until").notNull(),
  failures: integer("failures").notNull(),
});
