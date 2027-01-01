import { test } from "node:test";
import assert from "node:assert/strict";
import { ConflictException, Logger } from "@nestjs/common";
import type { AppleMusicConnectionsService } from "../apple-music/index.js";
import { FakeAppleMusicAdapter } from "../integrations/index.js";
import { AppleMusicPlaylistsService } from "./apple-music-playlists.service.js";

const catalog = {
  kind: "catalog",
  storefront: "us",
  playlistId: "pl.a",
} as const;
const library = { kind: "library", playlistId: "p.a" } as const;

function setup() {
  const apple = new FakeAppleMusicAdapter();
  const asked: string[] = [];
  const connections = {
    require: async (userId: string) => {
      asked.push(userId);
      return { userToken: "fake-music-user-ana", storefront: "us" };
    },
    refused: async () => new ConflictException("refused"),
  } as unknown as AppleMusicConnectionsService;
  apple.addLibraryPlaylist({ id: "p.a", name: "Mine", tracks: [] });
  apple.addCatalogPlaylist({
    id: "pl.a",
    storefront: "us",
    name: "Hits",
    tracks: [],
  });
  return {
    apple,
    asked,
    service: new AppleMusicPlaylistsService(apple, connections),
  };
}

test("a catalog playlist needs no sign-in", async () => {
  const { service, asked } = setup();
  assert.equal((await service.read("u1", catalog))?.name, "Hits");
  assert.deepEqual(asked, []);
});

test("a library playlist is read with the person's own sign-in", async () => {
  const { service, asked } = setup();
  assert.equal((await service.read("u1", library))?.name, "Mine");
  assert.equal(
    await service.read("u1", { kind: "library", playlistId: "p.other" }),
    null,
  );
  assert.deepEqual(asked, ["u1", "u1"]);
});

test("a refused read asks the connection service why", async () => {
  const { apple, service } = setup();
  apple.setWriteFailure("expired");
  await assert.rejects(service.list("u1"), { message: "refused" });
  await assert.rejects(service.read("u1", library), { message: "refused" });
});

test("an Apple failure becomes a plain 502", async (t) => {
  t.mock.method(Logger.prototype, "error", () => {});
  const { apple, service } = setup();
  apple.refuseDeveloperToken();
  await assert.rejects(service.read("u1", catalog), {
    status: 502,
    message: "Apple Music is not answering right now",
  });
});

test("a summary gives the name and count, signing in only for the library", async () => {
  const { service, asked } = setup();
  assert.partialDeepStrictEqual(await service.summary("u1", catalog), {
    name: "Hits",
    trackCount: 0,
  });
  assert.deepEqual(asked, []);
  assert.partialDeepStrictEqual(await service.summary("u1", library), {
    name: "Mine",
    trackCount: 0,
  });
  assert.deepEqual(asked, ["u1"]);
});

test("a refused summary asks the connection service why", async () => {
  const { apple, service } = setup();
  apple.setWriteFailure("no-subscription");
  await assert.rejects(service.summary("u1", library), { message: "refused" });
});
