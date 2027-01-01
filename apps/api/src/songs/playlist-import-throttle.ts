import type { ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { testingEnabled } from "../testing/testing.enabled.js";

// Per signed-in user and route: a public link is read on the server's own Apple token.
export const PLAYLIST_IMPORT_LIMIT = 30;

// Fake-mode tests share users, so only a request naming its own bucket is limited.
const testBucket = (req: Request): string =>
  testingEnabled() ? String(req.headers["x-test-ip"] ?? "") : "";

export const playlistImportThrottle = {
  name: "playlist-import",
  ttl: 60_000,
  limit: (context: ExecutionContext): number =>
    testingEnabled() && !testBucket(context.switchToHttp().getRequest())
      ? Number.MAX_SAFE_INTEGER
      : PLAYLIST_IMPORT_LIMIT,
  getTracker: (req: Record<string, unknown>): string => {
    const request = req as unknown as Request & { user?: { id: string } };
    return testBucket(request) || String(request.user?.id);
  },
};
