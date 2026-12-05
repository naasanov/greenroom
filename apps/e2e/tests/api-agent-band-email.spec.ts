import { expect, test } from "../src/fixtures.js";
import {
  AVA,
  createGig,
  createPractice,
  newBand,
  nextTuesday,
} from "./calendar-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

test("the agent band sends no calendar email while another band still does", async ({
  testApi,
}) => {
  const { ava, bandId: agentBand } = await newBand(testApi, { invites: true });
  const otherRes = await ava.api.post("/bands", { data: { name: "Other" } });
  const otherBand = ((await otherRes.json()) as { id: string }).id;
  await testApi.setAgentConfig({ bandId: agentBand, userId: ava.user.id });
  try {
    await testApi.calendarInvitesFlush();
    await testApi.calendarInvitesFor(undefined, true);

    const gig = await createGig(ava.api, agentBand, { title: "Seeded gig" });
    await createPractice(ava.api, agentBand, nextTuesday(7), {
      title: "Seeded practice",
    });
    await testApi.calendarInvitesFlush(agentBand);
    expect(await testApi.calendarInvitesFor()).toHaveLength(0);

    await createGig(ava.api, otherBand, { title: "Real gig" });
    await createPractice(ava.api, otherBand, nextTuesday(7), {
      title: "Real practice",
    });
    await testApi.calendarInvitesFlush(otherBand);
    const sent = await testApi.calendarInvitesFor(AVA);
    expect(sent.length).toBeGreaterThanOrEqual(2);
    expect(sent.every((m) => !m.subject.includes("Seeded"))).toBe(true);

    // Clearing the override restores email for the band.
    await testApi.setAgentConfig(null);
    await ava.api.patch(`/bands/${agentBand}/gigs/${gig.id}`, {
      data: { title: "Seeded gig renamed" },
    });
    await testApi.calendarInvitesFlush(agentBand);
    const after = await testApi.calendarInvitesFor(AVA);
    expect(after.some((m) => m.subject.includes("Seeded gig renamed"))).toBe(
      true,
    );
  } finally {
    await testApi.setAgentConfig(null);
  }
});
