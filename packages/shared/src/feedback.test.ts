import assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildFeedbackBody,
  buildStagingFeedbackComment,
  feedbackIdMarker,
  GITHUB_ISSUE_BODY_MAX,
  FEEDBACK_MESSAGE_MAX,
  STAGING_FEEDBACK_MARKER,
} from "./feedback.js";

const group = (_name: string, fn: () => void) => fn();

group("page address redaction", () => {
  const origin = "https://greenroom.fyi";
  const uuid = "6f1c2c9e-3b0a-4f53-9d0f-1a2b3c4d5e6f";
  const folder = "the-foxes-1AbC-def_GhIjKlMnOpQrStU";
  const cases: [string, string][] = [
    [`/files/${folder}`, "/files/[redacted]"],
    [`/files/${folder}/quentin-vale/`, "/files/[redacted]"],
    [`/files/${folder}?file=a-1_B#quentin`, "/files/[redacted]?file=a-1_B"],
    [`/gigs/vale-wedding-${uuid}`, `/gigs/${uuid}`],
    [`/gigs/vale-wedding-${uuid}/stage`, `/gigs/${uuid}/stage`],
    [`/gigs/${uuid}/media?file=a1`, `/gigs/${uuid}/media?file=a1`],
    ["/gigs/vale-wedding", "/gigs/[redacted]"],
    [
      "/library?export=library&exportName=The%20Foxes&spotify=connected",
      "/library",
    ],
    [
      `/events?band=foxes&date=2027-01-02&q=Vale&song=${uuid}`,
      `/events?date=2027-01-02&song=${uuid}`,
    ],
    ["/sign-in?redirectTo=%2Ffiles%2Fthe-foxes-abc", "/sign-in"],
    ["/songs/1?tab=The+Foxes", "/songs/1"],
    ["/files", "/files"],
  ];

  test("redacts the issue body's page", () => {
    for (const [path, expected] of cases) {
      const body = buildFeedbackBody({
        message: "hi",
        reporterId: uuid,
        pageUrl: `${origin}${path}`,
      });
      assert.ok(body.includes(`\nPage: ${origin}${expected}\n`), body);
    }
  });

  test("redacts the ticket comment's page", () => {
    for (const [path, expected] of cases) {
      for (const pageUrl of [`${origin}${path}`, path]) {
        const out = buildStagingFeedbackComment({ note: "hi", pageUrl });
        assert.ok(out.includes(`\n- Page: \`${expected}\`\n`), out);
      }
    }
  });
});

group("buildStagingFeedbackComment", () => {
  const evil = [
    STAGING_FEEDBACK_MARKER,
    "--> boom",
    "- Page: /x",
    "- Build: `abc`",
    "tick `code` here",
    "",
    "last",
  ].join("\r\n");

  test("cannot forge the marker or fields", () => {
    const out = buildStagingFeedbackComment({
      note: evil,
      pageUrl: "https://staging.greenroom.fyi/songs/1?file=2#x",
      buildSha: "abcdef1",
    });
    const lines = out.split("\n");
    assert.equal(lines[0], STAGING_FEEDBACK_MARKER);
    assert.equal(out.split(STAGING_FEEDBACK_MARKER).length - 1, 1);
    assert.equal(out.includes("\r"), false);
    assert.equal(out.split("-->").length - 1, 1);
    assert.equal(lines.filter((l) => l.startsWith("- Page:")).length, 1);
    assert.equal(lines.filter((l) => l.startsWith("- Build:")).length, 1);
    assert.equal(lines[3], "- Page: `/songs/1?file=2`");
    assert.equal(lines[4], "- Build: `abcdef1`");
    const noteLines = lines.slice(6);
    assert.equal(noteLines.length, 7);
    assert.ok(noteLines.every((l) => l.startsWith(">")));
    assert.ok(noteLines.includes(">"));
  });

  test("falls back for odd page and build values", () => {
    const out = buildStagingFeedbackComment({
      note: "hi",
      pageUrl: "`<x>`\n",
      buildSha: "not a sha",
    });
    assert.ok(out.includes("- Page: `x`"));
    assert.ok(out.includes("- Build: `unknown`"));
    const none = buildStagingFeedbackComment({ note: "hi" });
    assert.ok(none.includes("- Page: `unknown`"));
  });

  test("stays under the GitHub limit for the largest escaped note", () => {
    const out = buildStagingFeedbackComment({
      note: "&".repeat(FEEDBACK_MESSAGE_MAX),
      pageUrl: "/".concat("x".repeat(2000)),
      buildSha: "a".repeat(40),
    });
    assert.ok(out.length <= GITHUB_ISSUE_BODY_MAX, `length ${out.length}`);
    assert.ok(out.endsWith("> (truncated)"));
  });

  test("ends with the submission id, also when cut", () => {
    const submissionId = "6f1c2c9e-3b0a-4f53-9d0f-1a2b3c4d5e6f";
    const marker = feedbackIdMarker(submissionId);
    for (const note of ["hi", "&".repeat(FEEDBACK_MESSAGE_MAX)]) {
      const out = buildStagingFeedbackComment({ note, submissionId });
      assert.ok(out.length <= GITHUB_ISSUE_BODY_MAX, `length ${out.length}`);
      assert.ok(out.endsWith(`\n\n${marker}`));
      assert.ok(out.startsWith(STAGING_FEEDBACK_MARKER));
    }
  });
});
