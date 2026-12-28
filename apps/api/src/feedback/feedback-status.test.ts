import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { buildStagingFeedbackComment, type User } from "@greenroom/shared";
import { FakeGithubAdapter } from "../integrations/github/github.fake.js";
import {
  parseStagingFeedbackComment,
  statusFromReactions,
} from "./feedback-status.js";
import {
  clearFeedbackNotesCache,
  FeedbackStatusService,
  MAX_REACTION_CALLS,
} from "./feedback-status.service.js";

const ID = "6f1c2c9e-3b0a-4f53-9d0f-1a2b3c4d5e6f";
const bot = "factory-bot";
const r = (content: string, login: string) => ({ content, login });

describe("feedback status model", () => {
  it("reads only the pipeline login, rocket over eyes, none when unset", () => {
    assert.equal(statusFromReactions([], bot), "none");
    assert.equal(statusFromReactions([r("eyes", bot)], bot), "eyes");
    const both = [r("eyes", bot), r("rocket", "FACTORY-BOT")];
    assert.equal(statusFromReactions(both, bot), "rocket");
    assert.equal(statusFromReactions([r("rocket", "other")], bot), "none");
    assert.equal(statusFromReactions(both, null), "none");
  });

  it("parses the note and submission id; other comments are null", () => {
    const body = buildStagingFeedbackComment({
      note: "a <b> & c\n\nsecond",
      submissionId: ID,
    });
    assert.deepEqual(parseStagingFeedbackComment(body), {
      note: "a <b> & c\n\nsecond",
      submissionId: ID,
    });
    assert.equal(parseStagingFeedbackComment("looks good"), null);
    assert.equal(parseStagingFeedbackComment(`hi\n${body}`), null);
  });
});

describe("FeedbackStatusService", () => {
  afterEach(clearFeedbackNotesCache);
  const owner = { id: "u-owner" } as User;
  const note = buildStagingFeedbackComment({ note: "one", submissionId: ID });

  function setup(issues = [5]) {
    process.env.STAGING = "1";
    process.env.STAGING_FEEDBACK_OWNER_IDS = "u-owner";
    process.env.STAGING_PIPELINE_GITHUB_LOGIN = bot;
    const github = new FakeGithubAdapter();
    const staging = {
      changelog: async () => ({
        groups: [{ issues: issues.map((number) => ({ number })) }],
      }),
    };
    const reads = { lists: 0, reactions: 0 };
    const read = github.listIssueComments.bind(github);
    github.listIssueComments = (n, want) => (
      reads.lists++,
      read(n, (c) => {
        const ok = want(c);
        if (ok) reads.reactions++;
        return ok;
      })
    );
    return {
      github,
      reads,
      service: new FeedbackStatusService(github, staging as never),
    };
  }

  it("lists staged notes with status, caches reads, refuses non-owners", async () => {
    const { github, reads, service } = setup();
    await github.createIssueComment(5, note);
    await github.createIssueComment(5, "plain comment");
    await github.createIssueComment(9, note);

    assert.deepEqual((await service.list(owner)).notes, [
      { id: 1, issue: 5, note: "one", submissionId: ID, status: "none" },
    ]);
    github.seedReaction(1, r("rocket", bot));
    assert.equal((await service.list(owner)).notes[0]!.status, "none");
    assert.equal(reads.lists, 1);
    clearFeedbackNotesCache();
    assert.equal((await service.list(owner)).notes[0]!.status, "rocket");
    await assert.rejects(
      service.list({ id: "u-other" } as User),
      (e) => (e as { getStatus(): number }).getStatus() === 403,
    );
  });

  it("ignores comments by other authors and reads reactions only on marked ones", async () => {
    const { github, reads, service } = setup();
    await github.createIssueComment(5, note);
    await github.createIssueComment(5, "plain comment");
    await github.createIssueComment(5, note, "stranger");
    for (const id of [1, 2, 3]) github.seedReaction(id, r("rocket", bot));

    const { notes } = await service.list(owner);
    assert.deepEqual(
      notes.map((n) => [n.id, n.status]),
      [[1, "rocket"]],
    );
    assert.equal(reads.reactions, 1);
  });

  it("stops reading reactions past the per-refresh cap", async () => {
    const { github, reads, service } = setup([5, 6]);
    for (let i = 0; i < MAX_REACTION_CALLS + 2; i++) {
      await github.createIssueComment(5 + (i % 2), note);
      github.seedReaction(i + 1, r("rocket", bot));
    }
    const { notes } = await service.list(owner);
    assert.equal(notes.length, MAX_REACTION_CALLS + 2);
    assert.equal(reads.reactions, MAX_REACTION_CALLS);
    assert.equal(
      notes.filter((n) => n.status === "rocket").length,
      MAX_REACTION_CALLS,
    );
  });

  it("returns no notes for an issue whose comments fail to load", async () => {
    const { github, service } = setup([5, 6]);
    await github.createIssueComment(6, note);
    const read = github.listIssueComments.bind(github);
    github.listIssueComments = (n, w) =>
      n === 5 ? Promise.reject(new Error("404")) : read(n, w);
    assert.deepEqual(
      (await service.list(owner)).notes.map((n) => n.issue),
      [6],
    );
  });
});
