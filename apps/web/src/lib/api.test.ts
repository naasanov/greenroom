import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ApiError, readApiError } from "./api";

const json = (body: unknown, status: number, statusText = "") =>
  new Response(JSON.stringify(body), { status, statusText });

describe("readApiError", () => {
  it("reads message, code and extra fields from a full envelope", async () => {
    const err = await readApiError(
      json({ message: "Already exists", code: "DUPLICATE", songId: "s1" }, 409),
    );
    assert.ok(err instanceof ApiError);
    assert.equal(err.status, 409);
    assert.equal(err.message, "Already exists");
    assert.equal(err.code, "DUPLICATE");
    assert.equal(err.body.songId, "s1");
  });

  it("falls back to the status text when the message is missing", async () => {
    const err = await readApiError(json({ code: "X" }, 400, "Bad Request"));
    assert.equal(err.message, "Bad Request");
    assert.equal(err.code, "X");
  });

  it("falls back to the given text when there is no message or status text", async () => {
    assert.equal((await readApiError(json({}, 500))).message, "Request failed");
    assert.equal(
      (await readApiError(json({}, 500), "Upload failed")).message,
      "Upload failed",
    );
  });

  it("ignores non-string message and code values", async () => {
    const err = await readApiError(json({ message: 5, code: 7 }, 400, "Nope"));
    assert.equal(err.message, "Nope");
    assert.equal(err.code, undefined);
  });

  it("handles a non-JSON body", async () => {
    const err = await readApiError(
      new Response("<html>bad gateway</html>", {
        status: 502,
        statusText: "Bad Gateway",
      }),
    );
    assert.equal(err.status, 502);
    assert.equal(err.message, "Bad Gateway");
    assert.equal(err.code, undefined);
    assert.deepEqual(err.body, {});
  });

  it("handles a JSON body that is not an object", async () => {
    const err = await readApiError(json(null, 500, "Server Error"));
    assert.equal(err.message, "Server Error");
    assert.deepEqual(err.body, {});
  });
});
