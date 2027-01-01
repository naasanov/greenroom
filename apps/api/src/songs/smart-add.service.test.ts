import { test } from "node:test";
import assert from "node:assert/strict";
import {
  FakeAppleMusicAdapter,
  type SpotifyAdapter,
  type YoutubeAdapter,
} from "../integrations/index.js";
import { SmartAddService } from "./smart-add.service.js";
import type { SongsService } from "./songs.service.js";

const LINK = "https://music.apple.com/us/playlist/covers/pl.u-covers";

function setup() {
  const apple = new FakeAppleMusicAdapter();
  const service = new SmartAddService(
    { index: async () => ({}) } as unknown as SongsService,
    {} as SpotifyAdapter,
    {} as YoutubeAdapter,
    apple,
  );
  return { apple, service };
}

test("an Apple Music link is a playlist only while Apple Music is on", async () => {
  const { apple, service } = setup();
  assert.equal((await service.resolve("b1", LINK)).kind, "playlist");
  apple.setAvailable(false);
  assert.deepEqual(await service.resolve("b1", LINK), {
    kind: "search",
    candidates: [],
  });
});
