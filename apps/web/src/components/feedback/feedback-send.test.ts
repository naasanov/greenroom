import assert from "node:assert/strict";
import { test } from "node:test";
import { ApiError } from "@/lib/api";
import {
  deliverFeedback,
  isRestartFailure,
  submissionFor,
} from "./feedback-send";

const platform = (status: number) => new ApiError(status, "Bad Gateway");
const fromApi = (status: number) =>
  new ApiError(status, "Could not send feedback", undefined, {
    message: "Could not send feedback",
  });

/** A post that fails with each error in turn, then succeeds. */
function poster(...errors: unknown[]) {
  const calls: { id: string; retry: boolean }[] = [];
  const post = async (id: string, retry: boolean) => {
    calls.push({ id, retry });
    const error = errors.shift();
    if (error) throw error;
  };
  return { calls, post };
}

test("only network errors and bare 502/503 count as a restart", () => {
  assert.equal(isRestartFailure(new TypeError("Failed to fetch")), true);
  assert.equal(isRestartFailure(platform(502)), true);
  assert.equal(isRestartFailure(platform(503)), true);
  assert.equal(isRestartFailure(platform(500)), false);
  assert.equal(isRestartFailure(fromApi(502)), false);
  assert.equal(isRestartFailure(fromApi(503)), false);
  assert.equal(isRestartFailure(new Error("other")), false);
});

test("retries with the same id and flags every later attempt", async () => {
  const { calls, post } = poster(new TypeError("down"), platform(503));
  let waits = 0;
  await deliverFeedback(submissionFor(1, "retry me"), post, {
    delays: [0, 0, 0],
    onRetry: () => waits++,
  });
  assert.deepEqual(
    calls.map((c) => c.retry),
    [false, true, true],
  );
  assert.equal(new Set(calls.map((c) => c.id)).size, 1);
  assert.equal(waits, 2);
});

test("a kept note keeps its id when sent again by hand", async () => {
  const first = poster(new TypeError("down"), new TypeError("down"));
  await assert.rejects(
    deliverFeedback(submissionFor(2, "kept"), first.post, { delays: [0] }),
  );
  const second = poster();
  await deliverFeedback(submissionFor(2, "kept"), second.post);
  assert.equal(second.calls[0]!.id, first.calls[0]!.id);
  assert.equal(second.calls[0]!.retry, true);
});

test("a new note, another ticket or a delivered note gets a new id", async () => {
  const a = submissionFor(3, "note").id;
  assert.notEqual(submissionFor(3, "note edited").id, a);
  assert.notEqual(submissionFor(4, "note").id, submissionFor(3, "note").id);
  const sent = submissionFor(3, "same");
  await deliverFeedback(sent, poster().post);
  const again = submissionFor(3, "same");
  assert.notEqual(again.id, sent.id);
  assert.equal(again.attempted, false);
});

test("an answer from the api is not retried", async () => {
  const { calls, post } = poster(fromApi(502));
  await assert.rejects(
    deliverFeedback(submissionFor(5, "no"), post, { delays: [0, 0] }),
  );
  assert.equal(calls.length, 1);
});
