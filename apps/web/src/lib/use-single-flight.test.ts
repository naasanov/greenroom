import assert from "node:assert/strict";
import { test } from "node:test";
import { createSingleFlight } from "./use-single-flight";

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test("a second call in the same tick is ignored", async () => {
  const gate = deferred<string>();
  let calls = 0;
  const flight = createSingleFlight(() => {
    calls++;
    return gate.promise;
  });
  const first = flight.run();
  const second = flight.run();
  assert.equal(flight.isPending(), true);
  assert.equal(await second, undefined);
  assert.equal(calls, 1);
  gate.resolve("done");
  assert.equal(await first, "done");
  assert.equal(flight.isPending(), false);
});

test("a call after the previous one settles runs again", async () => {
  let calls = 0;
  const flight = createSingleFlight(async (n: number) => {
    calls++;
    return n * 2;
  });
  assert.equal(await flight.run(1), 2);
  assert.equal(await flight.run(2), 4);
  assert.equal(calls, 2);
});

test("a rejection resets the guard and reaches the caller", async () => {
  let calls = 0;
  const flight = createSingleFlight(async () => {
    calls++;
    if (calls === 1) throw new Error("boom");
    return "ok";
  });
  await assert.rejects(flight.run(), /boom/);
  assert.equal(flight.isPending(), false);
  assert.equal(await flight.run(), "ok");
});

test("a synchronous throw rejects and resets the guard", async () => {
  const flight = createSingleFlight((): string => {
    throw new Error("sync");
  });
  await assert.rejects(flight.run(), /sync/);
  assert.equal(flight.isPending(), false);
});

test("onChange reports pending transitions", async () => {
  const gate = deferred();
  const seen: boolean[] = [];
  const flight = createSingleFlight(
    () => gate.promise,
    (p) => seen.push(p),
  );
  const run = flight.run();
  flight.run();
  gate.resolve();
  await run;
  assert.deepEqual(seen, [true, false]);
});
