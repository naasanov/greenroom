import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Clock } from "./clock.js";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe("Clock", () => {
  it("reads real time without an offset", () => {
    const c = new Clock();
    const before = Date.now();
    const read = c.now();
    assert.ok(read >= before && read <= Date.now());
    assert.ok(Math.abs(c.date().getTime() - Date.now()) < 1000);
  });

  it("setNow keeps time flowing from the set instant", async () => {
    const c = new Clock();
    const target = Date.parse("2030-01-02T03:04:05Z");
    c.setNow(target);
    const first = c.now();
    assert.ok(first >= target && first < target + 1000);
    await sleep(20);
    assert.ok(c.now() - first >= 15);
    assert.equal(c.date().getUTCFullYear(), 2030);
  });

  it("reset returns to real time", () => {
    const c = new Clock();
    c.setNow(Date.parse("2030-01-02T03:04:05Z"));
    c.reset();
    assert.ok(Math.abs(c.now() - Date.now()) < 1000);
  });
});
