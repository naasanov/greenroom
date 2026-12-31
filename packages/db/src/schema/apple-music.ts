import { pgTable, text, uuid } from "drizzle-orm/pg-core";
import { createdAt, id, updatedAt } from "./helpers.js";
import { users } from "./users.js";

/** One Apple Music sign-in per user. Apple issues no refresh token, only this user token. */
export const appleMusicConnections = pgTable("apple_music_connections", {
  id: id(),
  userId: uuid("user_id")
    .notNull()
    .unique()
    .references(() => users.id, { onDelete: "cascade" }),
  userTokenEncrypted: text("user_token_encrypted").notNull(),
  storefront: text("storefront").notNull(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
});
