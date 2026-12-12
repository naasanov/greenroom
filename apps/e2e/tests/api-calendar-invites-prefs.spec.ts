import { users, type Database } from "@greenroom/db";
import { eq } from "drizzle-orm";
import { expect, test } from "../src/fixtures.js";
import type { TestApi } from "../src/test-api.js";
import {
  BEN,
  BEN_CAL,
  createGig,
  dateIn,
  newBand,
  type Client,
  type Json,
} from "./calendar-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

/** A band with one upcoming gig where only Ben can be emailed; his invites start off. */
async function setup(testApi: TestApi) {
  const { ava, bandId, join } = await newBand(testApi);
  const ben = await join(BEN);
  await createGig(ava.api, bandId, { date: dateIn(5) });

  /** Drains the reconcile queue and returns what was emailed, as "METHOD address". */
  const sent = async (): Promise<string[]> => {
    await testApi.calendarInvitesFlush(bandId);
    const mail = await testApi.calendarInvitesFor(undefined, true);
    return mail.map((m) => `${m.method} ${m.to}`).sort();
  };

  /** Patches Ben's profile and reports the statements that request issued. */
  const save = async (data: Json) => {
    await testApi.dbQueries(true);
    const res = await ben.api.patch("/auth/me", { data });
    expect(res.status(), await res.text()).toBe(200);
    const log = await testApi.dbQueries(true);
    const at = (prefix: string): number[] =>
      log.flatMap((q, i) => (q.startsWith(prefix) ? [i] : []));
    return {
      user: (await res.json()) as Json,
      writes: at('update "users"'),
      // The queue looks up the member's bands once per reconcile request.
      queued: at('select "band_id" from "memberships"'),
    };
  };

  await sent();
  return { ben, sent, save };
}

async function stored(db: Database, ben: Client) {
  const [row] = await db.select().from(users).where(eq(users.id, ben.user.id));
  return [row!.calendarInvitesEnabled, row!.calendarEmail];
}

test("the flag and the address are written by one statement before the reconcile is queued", async ({
  testApi,
  db,
}) => {
  const { ben, save } = await setup(testApi);
  const r = await save({
    calendarInvitesEnabled: true,
    calendarEmail: BEN_CAL,
  });
  expect(await stored(db, ben)).toEqual([true, BEN_CAL]);
  expect([r.user.calendarInvitesEnabled, r.user.calendarEmail]).toEqual([
    true,
    BEN_CAL,
  ]);
  expect(r.writes).toHaveLength(1);
  expect(r.queued).toHaveLength(1);
  expect(r.writes[0]!).toBeLessThan(r.queued[0]!);
});

test("the flag saved with a display name is also one write", async ({
  testApi,
}) => {
  const { save } = await setup(testApi);
  const r = await save({ displayName: "Benny", calendarInvitesEnabled: true });
  expect([r.user.displayName, r.user.calendarInvitesEnabled]).toEqual([
    "Benny",
    true,
  ]);
  expect(r.writes).toHaveLength(1);
  expect(r.queued).toHaveLength(1);
});

test("turning invites on with a new address never invites the old one", async ({
  testApi,
}) => {
  const { sent, save } = await setup(testApi);
  await save({ calendarInvitesEnabled: true, calendarEmail: BEN_CAL });
  expect(await sent()).toEqual([`REQUEST ${BEN_CAL}`]);
});

test("turning invites back on with a new address only cancels at the old one", async ({
  testApi,
}) => {
  const { sent, save } = await setup(testApi);
  await save({ calendarInvitesEnabled: true });
  expect(await sent()).toEqual([`REQUEST ${BEN}`]);
  await save({ calendarInvitesEnabled: false });
  expect(await sent()).toEqual([]);

  await save({ calendarInvitesEnabled: true, calendarEmail: BEN_CAL });
  expect(await sent()).toEqual([`CANCEL ${BEN}`, `REQUEST ${BEN_CAL}`].sort());
});

test("changing only the flag queues a reconcile, whether or not the value changes", async ({
  testApi,
  db,
}) => {
  const { ben, sent, save } = await setup(testApi);

  expect(
    (await save({ calendarInvitesEnabled: false })).queued,
  ).not.toHaveLength(0);
  expect(await sent()).toEqual([]);

  expect((await save({ calendarInvitesEnabled: true })).queued).toHaveLength(1);
  expect(await stored(db, ben)).toEqual([true, null]);
  expect(await sent()).toEqual([`REQUEST ${BEN}`]);

  expect((await save({ calendarInvitesEnabled: true })).queued).toHaveLength(1);
  expect(await sent()).toEqual([]);

  // Turning invites off leaves the invites already held in place.
  expect((await save({ calendarInvitesEnabled: false })).queued).toHaveLength(
    1,
  );
  expect(await stored(db, ben)).toEqual([false, null]);
  expect(await sent()).toEqual([]);
});

test("changing only the address while invites are on moves the invite", async ({
  testApi,
  db,
}) => {
  const { ben, sent, save } = await setup(testApi);
  await save({ calendarInvitesEnabled: true });
  await sent();

  expect((await save({ calendarEmail: BEN_CAL })).queued).toHaveLength(1);
  expect(await stored(db, ben)).toEqual([true, BEN_CAL]);
  expect(await sent()).toEqual([`CANCEL ${BEN}`, `REQUEST ${BEN_CAL}`].sort());

  expect((await save({ calendarEmail: BEN_CAL })).queued).toHaveLength(1);
  expect(await sent()).toEqual([]);

  expect((await save({ calendarEmail: null })).queued).toHaveLength(1);
  expect(await stored(db, ben)).toEqual([true, null]);
  expect(await sent()).toEqual([`CANCEL ${BEN_CAL}`, `REQUEST ${BEN}`].sort());
});

test("changing only the address while invites are off cancels what the old one holds", async ({
  testApi,
  db,
}) => {
  const { ben, sent, save } = await setup(testApi);
  // Nothing is held yet, so nothing is sent.
  expect((await save({ calendarEmail: BEN_CAL })).queued).toHaveLength(1);
  expect(await sent()).toEqual([]);

  await save({ calendarInvitesEnabled: true });
  await sent();
  await save({ calendarInvitesEnabled: false });
  await sent();

  expect((await save({ calendarEmail: null })).queued).toHaveLength(1);
  expect(await stored(db, ben)).toEqual([false, null]);
  expect(await sent()).toEqual([`CANCEL ${BEN_CAL}`]);
});

test("turning invites off with a new address cancels at the old one and sends nothing new", async ({
  testApi,
  db,
}) => {
  const { ben, sent, save } = await setup(testApi);
  await save({ calendarInvitesEnabled: true });
  await sent();

  const r = await save({
    calendarInvitesEnabled: false,
    calendarEmail: BEN_CAL,
  });
  expect(r.queued).not.toHaveLength(0);
  expect(await stored(db, ben)).toEqual([false, BEN_CAL]);
  expect(await sent()).toEqual([`CANCEL ${BEN}`]);
});

test("a patch without invite fields queues nothing", async ({ testApi }) => {
  const { sent, save } = await setup(testApi);
  await save({ calendarInvitesEnabled: true });
  await sent();

  const named = await save({ displayName: "Benny" });
  expect(named.writes).toHaveLength(1);
  expect(named.queued).toHaveLength(0);

  const empty = await save({});
  expect(empty.user.displayName).toBe("Benny");
  expect(empty.writes).toHaveLength(0);
  expect(empty.queued).toHaveLength(0);
  expect(await sent()).toEqual([]);
});
