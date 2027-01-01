import {
  boolean,
  date,
  integer,
  jsonb,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";
import { tstz, updatedAt } from "./helpers.js";
import { songs } from "./music.js";

/** One cached Songsterr search hit. */
export interface SongsterrCachedResult {
  songId: number;
  title: string;
  artist: string;
  instruments: string[];
  url: string;
}

/** The single Songsterr sign-in (id 1). The refresh token rotates, so this row is its only home. */
export const songsterrToken = pgTable("songsterr_token", {
  id: integer("id").primaryKey(),
  clientId: text("client_id").notNull(),
  refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
  accessTokenEncrypted: text("access_token_encrypted"),
  accessTokenExpiresAt: tstz("access_token_expires_at"),
  /** Hashes of every configured refresh token already taken in, so an old one never returns. */
  seenFingerprints: text("seen_fingerprints").array().notNull(),
  /** Set when the grant is refused; cleared by a new sign-in. */
  deadAt: tstz("dead_at"),
  pausedUntil: tstz("paused_until"),
  updatedAt: updatedAt(),
});

export const songsterrSearchCache = pgTable("songsterr_search_cache", {
  queryKey: text("query_key").primaryKey(),
  results: jsonb("results").$type<SongsterrCachedResult[]>().notNull(),
  fetchedAt: tstz("fetched_at").notNull().defaultNow(),
});

/** Searches sent and refused per UTC day. */
export const songsterrSearchDays = pgTable("songsterr_search_days", {
  day: date("day").primaryKey(),
  searches: integer("searches").notNull().default(0),
  refused: integer("refused").notNull().default(0),
});

/** The Songsterr link a band chose for a song; without a row the best match is shown. */
export const songTabChoices = pgTable("song_tab_choices", {
  songId: uuid("song_id")
    .primaryKey()
    .references(() => songs.id, { onDelete: "cascade" }),
  url: text("url").notNull(),
  title: text("title"),
  guitar: boolean("guitar").notNull().default(false),
  bass: boolean("bass").notNull().default(false),
  /** A pasted link that no search result carries. */
  custom: boolean("custom").notNull().default(false),
  updatedAt: updatedAt(),
});
