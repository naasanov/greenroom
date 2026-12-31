import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
  buildStagingApprovalComment,
  buildStagingFeedbackComment,
  STAGING_CHECKLIST_MARKER,
  type User,
} from "@greenroom/shared";
import { FakeGithubRepoReader } from "../integrations/github/github-repo.fake.js";
import { FakeGithubAdapter } from "../integrations/github/github.fake.js";
import { StagingService } from "../staging/staging.service.js";
import {
  checklistStatus,
  parseApprovalComment,
  parseChecklistComment,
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
const checklistComment = (text: string) =>
  [STAGING_CHECKLIST_MARKER, ...text.split("\n").map((l) => `> ${l}`)].join(
    "\n",
  );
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

  it("parses checklist items and derives tested from rocket plus the app's +1", () => {
    const body = checklistComment("Open &lt;Songs&gt; &amp; check\nthe order");
    assert.equal(
      parseChecklistComment(body),
      "Open <Songs> & check\nthe order",
    );
    assert.equal(parseChecklistComment("> plain quote"), null);
    assert.equal(parseChecklistComment(`hi\n${body}`), null);

    const app = "greenroom-app";
    const rocket = r("rocket", bot);
    const plus = r("+1", app);
    assert.equal(checklistStatus([], bot, app), "none");
    assert.equal(checklistStatus([r("eyes", bot)], bot, app), "eyes");
    assert.equal(checklistStatus([rocket], bot, app), "rocket");
    assert.equal(checklistStatus([rocket, plus], bot, app), "tested");
    assert.equal(checklistStatus([plus], bot, app), "none");
    assert.equal(
      checklistStatus([rocket, r("+1", "stranger")], bot, app),
      "rocket",
    );
  });
});

describe("FeedbackStatusService", () => {
  afterEach(clearFeedbackNotesCache);
  const owner = { id: "u-owner" } as User;
  const note = buildStagingFeedbackComment({ note: "one", submissionId: ID });

  function setup(issues = [5], head = { sha: "abc1234", status: "live" }) {
    process.env.STAGING = "1";
    process.env.STAGING_FEEDBACK_OWNER_IDS = "u-owner";
    process.env.STAGING_PIPELINE_GITHUB_LOGIN = bot;
    const github = new FakeGithubAdapter();
    const staging = {
      changelog: async () => ({
        groups: [
          {
            pr: { number: 7, headSha: head.sha },
            status: head.status,
            issues: issues.map((number) => ({ number })),
          },
        ],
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

describe("test checklist", () => {
  afterEach(clearFeedbackNotesCache);
  const owner = { id: "u-owner" } as User;
  const item = checklistComment("Export a setlist");

  function setup() {
    process.env.STAGING = "1";
    process.env.STAGING_FEEDBACK_OWNER_IDS = "u-owner";
    process.env.STAGING_PIPELINE_GITHUB_LOGIN = bot;
    const github = new FakeGithubAdapter();
    github.seedIssue({ number: 5, labels: ["factory:in-staging"] });
    const staging = {
      changelog: async () => ({
        groups: [{ pr: { headSha: "abc1234" }, issues: [{ number: 5 }] }],
      }),
    };
    return {
      github,
      service: new FeedbackStatusService(github, staging as never),
    };
  }
  const status = async (s: FeedbackStatusService) =>
    (await s.list(owner)).checklist.map((c) => [c.id, c.status]);

  it("lists only pipeline-authored items and walks none, rocket, tested", async () => {
    const { github, service } = setup();
    await github.createIssueComment(5, item, bot);
    await github.createIssueComment(5, item, "Stranger");
    await github.createIssueComment(5, item);
    await github.createIssueComment(5, "plain", bot);
    assert.deepEqual((await service.list(owner)).checklist, [
      { id: 1, issue: 5, text: "Export a setlist", status: "none" },
    ]);

    github.seedReaction(1, r("rocket", bot));
    clearFeedbackNotesCache();
    assert.deepEqual(await status(service), [[1, "rocket"]]);

    await service.markTested(owner, "1");
    assert.deepEqual(await status(service), [[1, "tested"]]);
  });

  it("is idempotent and adds one +1 by the app login", async () => {
    const { github, service } = setup();
    await github.createIssueComment(5, item, bot);
    await service.markTested(owner, "1");
    await service.markTested(owner, "1");
    assert.deepEqual(github.recordedComments()[0]!.reactions, [
      r("+1", "greenroom-app"),
    ]);
  });

  it("refuses non-owners, bad ids, non-items and unstaged issues", async () => {
    const { github, service } = setup();
    github.seedIssue({ number: 6, labels: [] });
    await github.createIssueComment(5, item, bot);
    await github.createIssueComment(5, item, "stranger");
    await github.createIssueComment(5, "plain", bot);
    await github.createIssueComment(6, item, bot);
    const code = (id: string, user = owner) =>
      service.markTested(user, id).then(
        () => 200,
        (e: { getStatus(): number }) => e.getStatus(),
      );
    assert.equal(await code("1", { id: "u-other" } as User), 403);
    assert.equal(await code("1.5"), 400);
    assert.equal(await code("abc"), 400);
    assert.equal(await code("99"), 404);
    assert.equal(await code("2"), 404);
    assert.equal(await code("3"), 404);
    assert.equal(await code("4"), 409);
    assert.equal(await code("1"), 200);
    assert.deepEqual(
      github.recordedComments().map((c) => c.reactions?.length ?? 0),
      [1, 0, 0, 0],
    );
  });

  it("refuses a pull request comment with 409", async () => {
    const { github, service } = setup();
    github.seedIssue({
      number: 7,
      labels: ["factory:in-staging"],
      isPullRequest: true,
    });
    await github.createIssueComment(7, item, bot);
    await assert.rejects(
      () => service.markTested(owner, "1"),
      (e: { getStatus(): number }) => e.getStatus() === 409,
    );
    assert.equal(github.recordedComments()[0]!.reactions?.length ?? 0, 0);
  });

  it("does not let a list in flight during markTested cache stale status", async () => {
    const { github, service } = setup();
    await github.createIssueComment(5, item, bot);
    github.seedReaction(1, r("rocket", bot));
    const read = github.listIssueComments.bind(github);
    let release!: () => void;
    const gate = new Promise<void>((res) => (release = res));
    let first = true;
    github.listIssueComments = async (n, want) => {
      const comments = await read(n, want);
      if (first) {
        first = false;
        await gate;
      }
      return comments;
    };
    const stale = service.list(owner);
    await new Promise((res) => setImmediate(res));
    await service.markTested(owner, "1");
    release();
    assert.equal((await stale).checklist[0]!.status, "rocket");
    assert.deepEqual(await status(service), [[1, "tested"]]);
  });

  it("shares the reaction read cap with notes", async () => {
    const { github, service } = setup();
    for (let i = 0; i < MAX_REACTION_CALLS + 2; i++) {
      await github.createIssueComment(5, item, bot);
      github.seedReaction(i + 1, r("rocket", bot));
    }
    const { checklist } = await service.list(owner);
    assert.equal(
      checklist.filter((c) => c.status === "rocket").length,
      MAX_REACTION_CALLS,
    );
  });
});

describe("prod approval", () => {
  afterEach(() => {
    clearFeedbackNotesCache();
    delete process.env.STAGED_PRS;
    delete process.env.BUILD_SHA;
  });
  const owner = { id: "u-owner" } as User;
  const head = "a".repeat(40);
  const next = "b".repeat(40);

  function setup() {
    process.env.STAGING = "1";
    process.env.STAGING_FEEDBACK_OWNER_IDS = "u-owner";
    process.env.STAGING_PIPELINE_GITHUB_LOGIN = bot;
    const github = new FakeGithubAdapter();
    github.seedIssue({ number: 5, labels: ["factory:in-staging"] });
    github.seedIssue({ number: 6, labels: [] });
    const group = {
      pr: { number: 7, headSha: head },
      status: "live",
      issues: [{ number: 5 }],
    };
    const changelog = async () => ({ groups: [group] });
    const staging = { changelog, freshChangelog: changelog };
    const service = new FeedbackStatusService(github, staging as never);
    const code = (issue: string, sha: string, user = owner) =>
      service.approve(user, issue, sha).then(
        () => 200,
        (e: { getStatus(): number }) => e.getStatus(),
      );
    return { github, service, group, code };
  }

  it("posts one marked comment per head, also for concurrent requests", async () => {
    process.env.BUILD_SHA = "c0ffee1";
    const { github, group, code } = setup();
    // A marker comment by anyone else does not count as an approval.
    await github.createIssueComment(
      5,
      buildStagingApprovalComment(head),
      "stranger",
    );
    assert.deepEqual(
      await Promise.all([code("5", head), code("5", head)]),
      [200, 200],
    );
    assert.equal(await code("5", head), 200);
    const [, mine, ...rest] = github.recordedComments();
    assert.equal(rest.length, 0);
    assert.equal(
      mine!.body,
      `<!-- greenroom-staging-approval v1 -->\n**Approved for prod**\n\n- Build: \`${head}\`\n- Staging build: \`c0ffee1\``,
    );
    assert.equal(parseApprovalComment(mine!.body), head);

    group.pr.headSha = next;
    assert.equal(await code("5", head), 409);
    assert.equal(await code("5", next), 200);
    assert.equal(github.recordedComments().length, 3);
  });

  it("takes a current head that is not live only from STAGED_PRS", async () => {
    const { group, code } = setup();
    group.status = "updating";
    assert.equal(await code("5", head), 409);
    process.env.STAGED_PRS = `7:${head}`;
    assert.equal(await code("5", head), 200);
    // Once the PR head moves, the head in STAGED_PRS is no longer approvable.
    group.pr.headSha = next;
    assert.equal(await code("5", head), 409);
    assert.equal(await code("5", next), 409);
    // A live head counts even when the api's STAGED_PRS lags behind it.
    group.status = "live";
    assert.equal(await code("5", head), 409);
    assert.equal(await code("5", next), 200);
  });

  it("reads the changelog past its cache, so a moved head is refused", async () => {
    const { github } = setup();
    const repo = new FakeGithubRepoReader();
    const staging = new StagingService(repo);
    const service = new FeedbackStatusService(github, staging);
    const push = (headSha: string) =>
      repo.setData({
        prs: [
          {
            number: 7,
            title: "t",
            url: "u",
            headSha,
            isCrossRepository: false,
            stagingState: "success",
            issues: [
              {
                number: 5,
                title: "t",
                url: "u",
                labels: ["factory:in-staging"],
              },
            ],
            commits: [],
          },
        ],
      });
    push(head);
    await staging.changelog();
    push(next);
    await assert.rejects(
      () => service.approve(owner, "5", head),
      (e: { getStatus(): number }) => e.getStatus() === 409,
    );
    // The refused client refetches and gets the new head, which it can approve.
    assert.equal((await staging.changelog()).groups[0]!.pr.headSha, next);
    await service.approve(owner, "5", next);
    assert.equal(github.recordedComments().length, 1);
  });

  it("refuses non-owners, bad ids and unstaged issues without posting", async () => {
    const { github, group, code } = setup();
    assert.equal(await code("5", head, { id: "u-other" } as User), 403);
    assert.equal(await code("x", head), 400);
    assert.equal(await code("6", head), 409);
    assert.equal(await code("99", head), 409);
    group.issues = [];
    assert.equal(await code("5", head), 409);
    assert.equal(github.recordedComments().length, 0);
  });

  it("lists the current head's approval with the pipeline's status", async () => {
    const { github, service, group } = setup();
    await service.approve(owner, "5", head);
    await github.createIssueComment(
      5,
      buildStagingApprovalComment(head),
      "stranger",
    );
    github.seedReaction(1, r("rocket", "stranger"));
    const approvals = async () => {
      clearFeedbackNotesCache();
      return (await service.list(owner)).approvals;
    };
    const mine = { id: 1, issue: 5, sha: head };
    assert.deepEqual(await approvals(), [{ ...mine, status: "none" }]);
    github.seedReaction(1, r("eyes", bot));
    assert.deepEqual(await approvals(), [{ ...mine, status: "eyes" }]);
    github.seedReaction(1, r("rocket", bot));
    assert.deepEqual(await approvals(), [{ ...mine, status: "rocket" }]);
    group.pr.headSha = next;
    assert.deepEqual(await approvals(), []);
  });
});
