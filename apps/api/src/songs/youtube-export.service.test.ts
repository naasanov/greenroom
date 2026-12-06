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

function setup(youtube = new FakeYoutubeAdapter()) {
  const revoked: string[] = [];
  const dropped: string[] = [];
  const connections = {
    getExportToken: async () => "fake-access-1",
    confirmRevoked: async (userId: string) => void revoked.push(userId),
    dropInsufficientScope: async (userId: string, token: string) =>
      void dropped.push(`${userId}:${token}`),
    loginRequired: () =>
      new HttpException({ code: "YOUTUBE_LOGIN_REQUIRED" }, 409),
  } as unknown as YoutubeConnectionsService;
  return {
    revoked,
    dropped,
    youtube,
    service: new YoutubeExportService(youtube, connections),
  };
}

test("an unauthorized write confirms the grant and keeps the partial playlist", async () => {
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

test("an upstream error mid-export leaves the connection untouched", async () => {
  const { revoked, dropped, youtube, service } = setup();
  youtube.setItemFailure({ after: 1, failure: "error" });
  await assert.rejects(service.exportSongs("u1", "Mix", SONGS), (e) => {
    assert.equal((e as HttpException).getStatus(), 502);
    return true;
  });
  assert.deepEqual([revoked, dropped], [[], []]);
});

test("a missing YouTube scope drops the connection without a refresh", async () => {
  const youtube = new FakeYoutubeAdapter();
  youtube.createPlaylist = async () => ({
    status: "unauthorized",
    insufficientScope: true,
  });
  const { revoked, dropped, service } = setup(youtube);
  await assert.rejects(service.exportSongs("u1", "Mix", SONGS), (e) => {
    assert.equal((e as HttpException).getStatus(), 409);
    return true;
  });
  assert.deepEqual([revoked, dropped], [[], ["u1:fake-access-1"]]);
});
