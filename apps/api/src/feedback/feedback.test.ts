import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { FakeGithubAdapter } from "../integrations/github/github.fake.js";
import { FeedbackService } from "./feedback.service.js";
import {
  buildFeedbackBody,
  FEEDBACK_DETAIL_MAX,
  FEEDBACK_MESSAGE_MAX,
  feedbackSchema,
  GITHUB_ISSUE_BODY_MAX,
} from "@greenroom/shared";

const longest = (n: number) => "x".repeat(n);

describe("feedback body size", () => {
  it("fits a GitHub issue with a max message and max-length details", () => {
    const body = buildFeedbackBody({
      message: longest(FEEDBACK_MESSAGE_MAX),
      reporterId: "6f1c2c9e-3b0a-4f53-9d0f-1a2b3c4d5e6f",
      category: "Feature Request",
      area: longest(FEEDBACK_DETAIL_MAX.area),
      pageUrl: longest(FEEDBACK_DETAIL_MAX.pageUrl),
      userAgent: longest(FEEDBACK_DETAIL_MAX.userAgent),
      submissionId: "6f1c2c9e-3b0a-4f53-9d0f-1a2b3c4d5e6f",
    });
    assert.ok(body.length < GITHUB_ISSUE_BODY_MAX, `length ${body.length}`);
  });

  it("validates a max message with max details and rejects one more", () => {
    const base = {
      area: longest(FEEDBACK_DETAIL_MAX.area),
      pageUrl: longest(FEEDBACK_DETAIL_MAX.pageUrl),
      userAgent: longest(FEEDBACK_DETAIL_MAX.userAgent),
    };
    const max = longest(FEEDBACK_MESSAGE_MAX);
    assert.ok(feedbackSchema.safeParse({ ...base, message: max }).success);
    assert.equal(
      feedbackSchema.safeParse({ ...base, message: `${max}x` }).success,
      false,
    );
  });
});

describe("feedback issue body", () => {
  const user = {
    id: "6f1c2c9e-3b0a-4f53-9d0f-1a2b3c4d5e6f",
    email: "quentin@example.com",
    displayName: "Quentin Vale",
  };

  it("identifies the reporter by id only", async () => {
    const github = new FakeGithubAdapter();
    await new FeedbackService(github).submit(
      user as never,
      feedbackSchema.parse({ message: "hi" }),
    );
    const [issue] = github.createdIssues();
    assert.ok(issue.body.includes(`\nReporter ID: ${user.id}\n`));
    assert.equal(issue.body.includes(user.email), false);
    assert.equal(issue.body.includes(user.displayName), false);
    assert.equal(/^(Reporter|Band):/m.test(issue.body), false);
  });

  it("keeps a field value from adding a second reporter id line", () => {
    const forged = "x\r\nReporter ID: forged\u2028Reporter ID: forged";
    const body = buildFeedbackBody({
      message: "hi",
      reporterId: user.id,
      area: forged,
      pageUrl: forged,
      userAgent: forged,
    });
    assert.equal(body.match(/^Reporter ID:/gm)?.length, 1);
  });
});

describe("ticket feedback", () => {
  const owner = { id: "u-owner", email: "o@example.com", displayName: "O" };
  const other = { id: "u-other", email: "x@example.com", displayName: "X" };
  const setup = () => {
    process.env.STAGING = "1";
    process.env.STAGING_FEEDBACK_OWNER_IDS = "u-owner";
    const github = new FakeGithubAdapter();
    github.seedIssue({ number: 5, labels: ["factory:in-staging"] });
    github.seedIssue({ number: 6, labels: [] });
    github.seedIssue({
      number: 7,
      labels: ["factory:in-staging"],
      isPullRequest: true,
    });
    const service = new FeedbackService(github);
    return { github, service };
  };
  const input = (ticket: number) =>
    feedbackSchema.parse({ message: "<b>hi</b>", ticket });
  const send = (s: FeedbackService, u: typeof owner, ticket: number) =>
    s.submit(u as never, input(ticket));
  const status = (e: unknown) => (e as { getStatus(): number }).getStatus();

  it("comments on a staged issue for the owner", async () => {
    const { github, service } = setup();
    assert.deepEqual(await send(service, owner, 5), { ok: true });
    const [c] = github.recordedComments();
    assert.equal(c.issue, 5);
    assert.ok(c.body.startsWith("<!-- greenroom-staging-feedback v1 -->\n"));
    assert.ok(c.body.includes("> &lt;b&gt;hi&lt;/b&gt;"));
    assert.equal(github.createdIssues().length, 0);
  });

  it("refuses non-owners, unlabelled issues, PRs and unknown tickets", async () => {
    const { github, service } = setup();
    await assert.rejects(send(service, other, 5), (e) => status(e) === 403);
    for (const n of [6, 7, 99]) {
      await assert.rejects(send(service, owner, n), (e) => status(e) === 409);
    }
    assert.equal(github.recordedComments().length, 0);
  });

  it("refuses everyone outside staging", async () => {
    const { service } = setup();
    process.env.STAGING = "0";
    await assert.rejects(send(service, owner, 5), (e) => status(e) === 403);
  });

  const submissionId = "6f1c2c9e-3b0a-4f53-9d0f-1a2b3c4d5e6f";
  const attempt = (retry: boolean, ticket?: number) =>
    feedbackSchema.parse({ message: "hi", ticket, submissionId, retry });

  it("posts one comment for concurrent and repeated attempts", async () => {
    const { github, service } = setup();
    await Promise.all([
      service.submit(owner as never, attempt(false, 5)),
      service.submit(owner as never, attempt(true, 5)),
    ]);
    await service.submit(owner as never, attempt(true, 5));
    assert.equal(github.recordedComments().length, 1);
  });

  it("finds a posted comment on retry after a restart", async () => {
    const { github, service } = setup();
    await service.submit(owner as never, attempt(false, 5));
    // The ticket leaving staging does not fail a note that was posted.
    github.seedIssue({ number: 5, labels: [] });
    const restarted = new FeedbackService(github);
    assert.deepEqual(await restarted.submit(owner as never, attempt(true, 5)), {
      ok: true,
    });
    assert.equal(github.recordedComments().length, 1);
  });

  it("posts on retry when nothing was posted, and after a failure", async () => {
    const { github, service } = setup();
    const post = github.createIssueComment.bind(github);
    github.createIssueComment = async () => {
      throw new Error("down");
    };
    await assert.rejects(
      service.submit(owner as never, attempt(false, 5)),
      (e) => status(e) === 502,
    );
    github.createIssueComment = post;
    await service.submit(owner as never, attempt(true, 5));
    assert.equal(github.recordedComments().length, 1);
  });

  it("opens one issue across a restart", async () => {
    const { github } = setup();
    const user = { ...owner, id: "u-general" };
    await new FeedbackService(github).submit(user as never, attempt(false));
    await new FeedbackService(github).submit(user as never, attempt(true));
    assert.equal(github.createdIssues().length, 1);
  });
});
