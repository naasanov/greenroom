import assert from "node:assert/strict";
import { test } from "node:test";
import { isTransientDriveError } from "./google-drive.errors.js";

const http = (status: number, reason?: string) =>
  Object.assign(new Error(`http ${status}`), {
    status,
    errors: reason ? [{ reason }] : undefined,
  });

test("network errors without a status are transient", () => {
  assert.equal(isTransientDriveError(new Error("socket hang up")), true);
  assert.equal(
    isTransientDriveError(
      Object.assign(new Error("x"), { code: "ECONNRESET" }),
    ),
    true,
  );
});

test("429, 408 and 5xx are transient", () => {
  for (const s of [408, 429, 500, 502, 503, 504])
    assert.equal(isTransientDriveError(http(s)), true, String(s));
});

test("a 403 is transient only when it names a rate limit or quota", () => {
  assert.equal(isTransientDriveError(http(403, "userRateLimitExceeded")), true);
  assert.equal(isTransientDriveError(http(403, "rateLimitExceeded")), true);
  assert.equal(isTransientDriveError(http(403, "dailyLimitExceeded")), false);
  assert.equal(isTransientDriveError(http(403, "forbidden")), false);
  assert.equal(isTransientDriveError(http(403)), false);
});

test("other 4xx answers are definitive", () => {
  for (const s of [400, 401, 404])
    assert.equal(isTransientDriveError(http(s)), false, String(s));
});

test("a rate limit is read from an unparsed error body", () => {
  const body = JSON.stringify({
    error: { errors: [{ reason: "userRateLimitExceeded" }] },
  });
  assert.equal(
    isTransientDriveError(Object.assign(new Error(body), { status: 403 })),
    true,
  );
  assert.equal(
    isTransientDriveError({ status: 403, response: { data: body } }),
    true,
  );
});

test("a fetch timeout is transient despite its numeric code", () => {
  assert.equal(
    isTransientDriveError(new DOMException("timed out", "TimeoutError")),
    true,
  );
});
