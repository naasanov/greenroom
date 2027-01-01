import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpException, Logger } from "@nestjs/common";
import { songLinkCache, songLinks, songs, type Database } from "@greenroom/db";
import type { AppleMusicConnectionsService } from "../apple-music/index.js";
import { FakeAppleMusicAdapter } from "../integrations/index.js";
import {
  AppleMusicExportService,
  type AppleMusicExportableSong,
} from "./apple-music-export.service.js";

const TOKEN = "fake-music-user-ana";

const song = (
  n: number,
  extra: Partial<AppleMusicExportableSong> = {},
): AppleMusicExportableSong => ({
  id: `song-${n}`,
  title: `Tune ${n}.`,
  artist: "Owls",
  durationSeconds: 200,
  spotifyTrackId: null,
  youtubeUrl: null,
  ...extra,
});

const catalogSong = (id: string, name: string) => ({
  id,
  name,
  artistName: "Owls",
  durationMs: 200_000,
});

/** Answers each table's query with the rows given for it. */
function stubDb(rows: {
  own?: unknown[];
  links?: unknown[];
  cache?: unknown[];
}): Database {
  const byTable = new Map<unknown, unknown[]>([
    [songs, rows.own ?? []],
    [songLinks, rows.links ?? []],
    [songLinkCache, rows.cache ?? []],
  ]);
  return {
    select: () => ({
      from: (table: unknown) => {
        const result = Promise.resolve(byTable.get(table) ?? []);
        const where = () => Object.assign(result, { orderBy: () => result });
        return { where };
      },
    }),
  } as unknown as Database;
}

function setup(rows: Parameters<typeof stubDb>[0] = {}) {
  const apple = new FakeAppleMusicAdapter();
  const refused: string[] = [];
  const connections = {
    require: async () => ({ userToken: TOKEN, storefront: "us" }),
    refusedWrite: async (userId: string) => {
      refused.push(userId);
      return new HttpException({ code: "REFUSED" }, 409);
    },
  } as unknown as AppleMusicConnectionsService;
  const service = new AppleMusicExportService(stubDb(rows), apple, connections);
  return { apple, service, refused };
}

const httpError = (status: number, body: object) => (err: unknown) => {
  assert.ok(err instanceof HttpException);
  assert.equal(err.getStatus(), status);
  assert.partialDeepStrictEqual(err.getResponse(), body);
  return true;
};

test("uses the own id, then the reference link, then the cached link, then search", async () => {
  const list = [
    song(1),
    song(2),
    song(3, { spotifyTrackId: "abc" }),
    song(4),
    song(5),
  ];
  const { apple, service } = setup({
    own: [{ id: "song-1", appleMusicId: "101" }],
    links: [
      {
        songId: "song-2",
        label: "Apple Music",
        value: "https://music.apple.com/us/album/x/9?i=102",
      },
    ],
    cache: [
      {
        sourceUrl: "https://open.spotify.com/track/abc",
        links: { apple_music: "https://music.apple.com/gb/song/x/903" },
      },
    ],
  });
  apple.addSongs([
    catalogSong("101", "Own"),
    catalogSong("102", "Linked"),
    // The other store's id 903 is this one here.
    { ...catalogSong("103", "Cached"), equivalentOf: "903" },
    catalogSong("104", "Tune 4."),
  ]);

  const result = await service.exportSongs("u1", "Set", list);

  assert.deepEqual(apple.createdPlaylists()[0]!.songIds, [
    "101",
    "102",
    "103",
    "104",
  ]);
  assert.equal(result.exported, 4);
  assert.deepEqual(result.skipped, [{ songId: "song-5", title: "Tune 5." }]);
});

test("adds in batches and reports where a half-filled playlist is", async (t) => {
  t.mock.method(Logger.prototype, "error", () => {});
  const list = Array.from({ length: 150 }, (_, i) => song(i));
  const { apple, service } = setup();
  apple.addSongs(list.map((s, i) => catalogSong(String(1000 + i), s.title)));
  const add = apple.addTracks.bind(apple);
  let batches = 0;
  apple.addTracks = async (token, id, ids) => {
    if (++batches === 2) throw new Error("boom");
    return add(token, id, ids);
  };

  await assert.rejects(
    service.exportSongs("u1", "Set", list),
    httpError(502, { playlistId: "p.fake1", exported: 100 }),
  );
});

test("songs past the cap are left out, not looked up", async () => {
  const list = Array.from({ length: 305 }, (_, i) => song(i));
  const { apple, service } = setup();
  apple.addSongs(list.map((s, i) => catalogSong(String(1000 + i), s.title)));

  const result = await service.exportSongs("u1", "Set", list);

  assert.equal(result.exported, 300);
  assert.equal(result.leftOut, 5);
  assert.deepEqual(result.skipped, []);
});

test("nothing matched creates no playlist", async () => {
  const { apple, service } = setup();
  await assert.rejects(
    service.exportSongs("u1", "Set", [song(1)]),
    httpError(422, { code: "NOTHING_TO_EXPORT" }),
  );
  assert.deepEqual(apple.createdPlaylists(), []);
});

test("a refused write asks the connection what went wrong", async () => {
  const { apple, service, refused } = setup();
  apple.addSongs([catalogSong("1", "Tune 1.")]);
  apple.setWriteFailure("no-subscription");
  await assert.rejects(
    service.exportSongs("u1", "Set", [song(1)]),
    httpError(409, { code: "REFUSED" }),
  );
  assert.deepEqual(refused, ["u1"]);
});
