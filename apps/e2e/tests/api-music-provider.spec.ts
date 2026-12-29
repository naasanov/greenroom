import { USERS } from "@greenroom/db";
import { expect, test } from "../src/fixtures.js";
import { apiAs } from "./library-helpers.js";

test.skip(({ isMobile }) => isMobile, "API-level spec, desktop only");

test("the profile starts without a music app and saves, clears and validates it", async ({
  testApi,
}) => {
  await testApi.seed("band");
  const api = await apiAs(testApi, USERS.ava.email);
  expect((await (await api.get("/auth/me")).json()).musicProvider).toBeNull();

  for (const provider of ["spotify", "youtube-music", "apple-music"]) {
    const res = await api.patch("/auth/me", {
      data: { musicProvider: provider },
    });
    expect(res.status()).toBe(200);
    expect((await res.json()).musicProvider).toBe(provider);
    expect((await (await api.get("/auth/me")).json()).musicProvider).toBe(
      provider,
    );
  }

  // Other profile edits leave the choice alone; null clears it.
  const rename = await api.patch("/auth/me", {
    data: { displayName: "Ava B" },
  });
  expect((await rename.json()).musicProvider).toBe("apple-music");
  const cleared = await api.patch("/auth/me", {
    data: { musicProvider: null },
  });
  expect((await cleared.json()).musicProvider).toBeNull();

  const bad = await api.patch("/auth/me", { data: { musicProvider: "tidal" } });
  expect(bad.status()).toBe(400);
});
