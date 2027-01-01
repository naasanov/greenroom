import { test } from "node:test";
import assert from "node:assert/strict";
import type { Database } from "@greenroom/db";
import type { SpotifyAdapter } from "../integrations/index.js";
import type { JobsService } from "../jobs/index.js";
import type { SpotifyConnectionsService } from "../spotify-connect/index.js";
import type { AppleMusicPlaylistsService } from "./apple-music-playlists.service.js";
import { ImportsService } from "./imports.service.js";
import type { SongsService } from "./songs.service.js";

const LINK = "music.apple.com/us/playlist/covers/pl.u-covers";

function setup(found: { name: string; trackCount: number | null } | null) {
  const calls: string[] = [];
  const apple = {
    configured: () => true,
    summary: async () => {
      calls.push("summary");
      return found;
    },
    read: async () => {
      calls.push("read");
      return null;
    },
  } as unknown as AppleMusicPlaylistsService;
  const jobs = {
    send: async () => void calls.push("send"),
  } as unknown as JobsService;
  const service = new ImportsService(
    {} as Database,
    {} as SpotifyAdapter,
    jobs,
    {} as SongsService,
    {} as SpotifyConnectionsService,
    apple,
  );
  return { calls, service };
}

test("checking and starting an Apple Music import never read the songs", async () => {
  const { calls, service } = setup({ name: "Covers", trackCount: 7 });
  assert.deepEqual(await service.check("u1", LINK), {
    status: "importable",
    name: "Covers",
    trackCount: 7,
  });
  assert.partialDeepStrictEqual(await service.start("u1", "b1", LINK), {
    status: "queued",
    playlistName: "Covers",
    total: 7,
  });
  assert.deepEqual(calls, ["summary", "summary", "send"]);
});

test("a playlist with no known count starts at zero, and a missing one not at all", async () => {
  const unknown = setup({ name: "Long", trackCount: null });
  assert.equal((await unknown.service.start("u1", "b1", LINK)).total, 0);
  const missing = setup(null);
  await assert.rejects(missing.service.start("u1", "b1", LINK), {
    status: 404,
  });
  assert.deepEqual(missing.calls, ["summary"]);
});
