import assert from "node:assert/strict";
import { describe, it } from "node:test";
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
      displayName: longest(FEEDBACK_DETAIL_MAX.displayName),
      email: longest(FEEDBACK_DETAIL_MAX.email),
      band: longest(FEEDBACK_DETAIL_MAX.bandName),
      category: "Feature Request",
      area: longest(FEEDBACK_DETAIL_MAX.area),
      pageUrl: longest(FEEDBACK_DETAIL_MAX.pageUrl),
      userAgent: longest(FEEDBACK_DETAIL_MAX.userAgent),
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
