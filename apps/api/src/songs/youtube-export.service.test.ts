import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpException } from "@nestjs/common";
import { FakeYoutubeAdapter } from "../integrations/index.js";
import type { YoutubeConnectionsService } from "../youtube-connect/index.js";
import { YoutubeExportService } from "./youtube-export.service.js";

const SONGS = ["aaaaaaaaaaa", "bbbbbbbbbbb"].map((v, i) => ({
  id: `s${i}`,
  title: `Song ${i}`,
  youtubeUrl: `https://youtu.be/${v}`,
  youtubeMusicUrl: null,
}));

function setup() {
  const revoked: string[] = [];
  const connections = {
    getExportToken: async () => "fake-access-1",
    markRevoked: async (userId: string) => void revoked.push(userId),
    loginRequired: () =>
      new HttpException({ code: "YOUTUBE_LOGIN_REQUIRED" }, 409),
  } as unknown as YoutubeConnectionsService;
  const youtube = new FakeYoutubeAdapter();
  return {
    revoked,
    youtube,
    service: new YoutubeExportService(youtube, connections),
  };
}

test("a revoke mid-export marks the connection and keeps the partial playlist", async () => {
  const { revoked, youtube, service } = setup();
  youtube.setItemFailure({ after: 1, failure: "unauthorized" });
  await assert.rejects(service.exportSongs("u1", "Mix", SONGS), (e) => {
    assert.ok(e instanceof HttpException);
    assert.equal(e.getStatus(), 409);
    assert.equal((e.getResponse() as { exported: number }).exported, 1);
    return true;
  });
  assert.deepEqual(revoked, ["u1"]);
});

test("a quota failure mid-export does not mark the connection", async () => {
  const { revoked, youtube, service } = setup();
  youtube.setItemFailure({ after: 1, failure: "quota-exceeded" });
  await assert.rejects(service.exportSongs("u1", "Mix", SONGS), (e) => {
    assert.equal((e as HttpException).getStatus(), 503);
    return true;
  });
  assert.deepEqual(revoked, []);
});
