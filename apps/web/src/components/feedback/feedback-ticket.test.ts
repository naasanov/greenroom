import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clearTicketFeedback,
  getTicketFeedback,
  pickOpenPath,
  requestTicketFeedback,
  selectTicketIssue,
  ticketBuildSha,
} from "./feedback-ticket";

test("pickOpenPath returns the first safe path", () => {
  assert.equal(
    pickOpenPath([
      { openPath: null },
      { openPath: "https://evil.example/x" },
      { openPath: "//evil.example" },
      { openPath: "/songs/1?file=2" },
      { openPath: "/later" },
    ]),
    "/songs/1?file=2",
  );
});

test("pickOpenPath returns null without a safe path", () => {
  assert.equal(pickOpenPath([]), null);
  assert.equal(pickOpenPath([{ openPath: "javascript:alert(1)" }]), null);
});

test("ticketBuildSha keeps hex SHAs and drops dev", () => {
  assert.equal(ticketBuildSha("abc1234"), "abc1234");
  assert.equal(ticketBuildSha("dev"), undefined);
  assert.equal(ticketBuildSha("abc12"), undefined);
  assert.equal(ticketBuildSha("ABC1234"), undefined);
});

test("the store holds a request, switches issue and clears", () => {
  const issues = [
    { number: 1, title: "A" },
    { number: 2, title: "B" },
  ];
  requestTicketFeedback({ issues, selected: 99 });
  assert.equal(getTicketFeedback()?.selected, 1);
  selectTicketIssue(2);
  assert.equal(getTicketFeedback()?.selected, 2);
  selectTicketIssue(77);
  assert.equal(getTicketFeedback()?.selected, 2);
  clearTicketFeedback();
  assert.equal(getTicketFeedback(), null);
  requestTicketFeedback({ issues: [], selected: 1 });
  assert.equal(getTicketFeedback(), null);
});
