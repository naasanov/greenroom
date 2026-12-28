import type { Page } from "@playwright/test";
import { BANDS, USERS } from "@greenroom/db";
import { WEB_URL } from "../src/env.js";
import { expect, test } from "../src/fixtures.js";
import {
  apiAs,
  cards,
  fabAction,
  openLibrary,
  sheet,
} from "./library-helpers.js";

const SPOTIFY_URL = "https://open.spotify.com/track/fakeTrack3";
const base = `/bands/${BANDS.nightOwls.id}/songs`;
const chips = (page: Page) => sheet(page).getByTestId("suggestion-chip");
const chip = (page: Page, label: string) =>
  chips(page).filter({ hasText: new RegExp(`^${label}$`) });

test.beforeEach(async ({ testApi, loginAs }) => {
  await testApi.seed("band");
  await loginAs(USERS.ava.email);
});

/** Reveals chips hidden behind the dots chip, when there are any. */
async function revealAll(page: Page) {
  const more = sheet(page).getByTestId("suggestion-chips-more");
  if (
    (await more.count()) > 0 &&
    (await more.getAttribute("aria-expanded")) === "false"
  ) {
    await more.click();
  }
}

/** Opens the add form prefilled from the Spotify fake's "Take Me Out". */
async function addFromSpotify(page: Page) {
  await openLibrary(page);
  await fabAction(page, "add-song");
  await sheet(page)
    .getByRole("textbox", { name: "Song link or search" })
    .fill(SPOTIFY_URL);
  await sheet(page).getByTestId("candidate").first().click();
  await sheet(page)
    .getByTestId("candidate-preview")
    .getByRole("button", { name: "Use this song" })
    .click();
  await expect(sheet(page).getByLabel("Title")).toHaveValue("Take Me Out");
}

async function seedAll(testApi: {
  seedMusicLink: (u: string, l: Record<string, string>) => Promise<void>;
}) {
  await testApi.seedMusicLink(SPOTIFY_URL, {
    spotify: SPOTIFY_URL,
    youtube_music: "https://music.youtube.com/watch?v=tmo",
    youtube: "https://www.youtube.com/watch?v=tmo",
    apple_music: "https://music.apple.com/us/song/tmo",
    tidal: "https://tidal.com/track/1",
    deezer: "https://deezer.com/track/1",
  });
}

test("add mode: chips sit beside Add row, show label and icon only, tap adds a row", async ({
  page,
  testApi,
}) => {
  await seedAll(testApi);
  await addFromSpotify(page);
  const s = sheet(page);
  // Spotify is already a row, so it has no chip; tidal and deezer are not whitelisted.
  await expect(chips(page)).toHaveText([
    "YouTube Music",
    "YouTube",
    "Apple Music",
  ]);
  const lastRow = await s.getByTestId("link-row").last().boundingBox();
  const row = await chips(page).first().boundingBox();
  expect(row!.y).toBeGreaterThan(lastRow!.y + lastRow!.height - 1);
  const add = await s.getByRole("button", { name: "Add row" }).boundingBox();
  expect(Math.abs(row!.y - add!.y)).toBeLessThan(2);
  // The URL is never shown.
  await expect(chips(page).first()).not.toContainText("http");

  await chip(page, "Apple Music").click();
  await expect(chip(page, "Apple Music")).toHaveCount(0);
  const rows = s.getByTestId("link-row");
  await expect(rows).toHaveCount(2);
  await expect(
    rows.last().getByRole("combobox", { name: "Reference label" }),
  ).toHaveValue("Apple Music");
  await expect(
    rows.last().getByRole("textbox", { name: "Reference value" }),
  ).toHaveValue("https://music.apple.com/us/song/tmo");
});

test("edit mode shows chips and hides references the song already has", async ({
  page,
  testApi,
}) => {
  await seedAll(testApi);
  const api = await apiAs(testApi, USERS.ava.email);
  const created = await (
    await api.post(base, {
      data: {
        title: "Take Me Out",
        artist: "Franz Ferdinand",
        references: [
          { label: "Spotify", value: SPOTIFY_URL },
          { label: "youtube", value: "https://youtu.be/elsewhere" },
        ],
      },
    })
  ).json();
  expect(created.references).toHaveLength(2);
  await openLibrary(page);
  await cards(page).filter({ hasText: "Take Me Out" }).click();
  await sheet(page).getByRole("button", { name: "Edit" }).click();
  // No Spotify chip (row exists) and no YouTube chip (label matches a row).
  await expect(chips(page)).toHaveText(["YouTube Music", "Apple Music"]);
  await chip(page, "YouTube Music").click();
  await expect(sheet(page).getByTestId("link-row")).toHaveCount(3);
  await expect(chips(page)).toHaveText(["Apple Music"]);
  // Nothing is saved until the form is.
  const stored = await (await api.get(`${base}/${created.id}`)).json();
  expect(stored.references).toHaveLength(2);
});

test("no match shows no chip and no error, and saving still works", async ({
  page,
  testApi,
}) => {
  await addFromSpotify(page);
  // Nothing seeded for this link: MusicLink's empty result is a non-match.
  await expect
    .poll(async () => (await testApi.suggestionCalls()).musiclink)
    .toEqual([SPOTIFY_URL]);
  await expect(sheet(page).getByTestId("link-row")).toHaveCount(1);
  await expect(chips(page)).toHaveCount(0);
  await expect(sheet(page).getByRole("alert")).toHaveCount(0);
  await sheet(page).getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(/\/songs\/[0-9a-f-]+$/);
});

test("a failing lookup shows no chip and no error, and saving still works", async ({
  page,
  testApi,
}) => {
  await seedAll(testApi);
  await testApi.failSuggestions({ musiclink: true });
  await addFromSpotify(page);
  // The failing fake was reached, so the silence comes from the failure path.
  await expect
    .poll(async () => (await testApi.suggestionCalls()).musiclink)
    .toEqual([SPOTIFY_URL]);
  await expect(chips(page)).toHaveCount(0);
  await expect(sheet(page).getByRole("alert")).toHaveCount(0);
  expect(await testApi.linkCacheRow(SPOTIFY_URL)).toBeNull();
  await sheet(page).getByLabel("Title").fill("Take Me Out Once More");
  await sheet(page).getByRole("button", { name: "Done" }).click();
  await expect(page).toHaveURL(/\/songs\/[0-9a-f-]+$/);
});

test("ranking: most used labels first, whitelist order breaks ties, order holds", async ({
  page,
  testApi,
}) => {
  // youtu.be differs from the suggested YouTube host, so all four chips stay.
  const source = "https://youtu.be/rankvid1";
  await testApi.seedMusicLink(source, {
    spotify: "https://open.spotify.com/track/rank",
    youtube_music: "https://music.youtube.com/watch?v=rank",
    youtube: "https://www.youtube.com/watch?v=rank",
    apple_music: "https://music.apple.com/us/song/rank",
  });
  const api = await apiAs(testApi, USERS.ava.email);
  await api.post(base, {
    data: {
      title: "Other Song",
      references: [
        { label: "Apple Music", value: "https://music.apple.com/us/song/a" },
        { label: "YouTube", value: "https://youtu.be/y" },
      ],
    },
  });
  await api.post(base, {
    data: {
      title: "Another Song",
      references: [
        { label: "Apple Music", value: "https://music.apple.com/us/song/b" },
      ],
    },
  });
  await api.post(base, {
    data: {
      title: "Ranked Song",
      references: [{ label: "Chart", value: source }],
    },
  });
  await openLibrary(page);
  await cards(page).filter({ hasText: "Ranked Song" }).click();
  await sheet(page).getByRole("button", { name: "Edit" }).click();
  // Apple Music (2 songs) leads YouTube (1), then the unused ones in whitelist order.
  // Four chips fit on desktop; on narrow viewports the rest sit behind the dots chip.
  await expect(chips(page).first()).toBeVisible();
  await revealAll(page);
  await expect(chips(page)).toHaveText([
    "Apple Music",
    "YouTube",
    "Spotify",
    "YouTube Music",
  ]);
  // Chips wrap instead of scrolling: none spills past the sheet's right edge.
  const sheetBox = (await sheet(page).boundingBox())!;
  for (const box of await chips(page).evaluateAll((els) =>
    els.map((e) => e.getBoundingClientRect().right),
  )) {
    expect(box).toBeLessThanOrEqual(sheetBox.x + sheetBox.width + 1);
  }

  await chip(page, "YouTube").click();
  await revealAll(page);
  await expect(chips(page)).toHaveText([
    "Apple Music",
    "Spotify",
    "YouTube Music",
  ]);
  // Title and artist edits neither reorder the chips nor trigger a new lookup.
  await sheet(page).getByLabel("Artist").fill("Franz Ferdinand");
  await sheet(page).getByLabel("Title").fill("Ranked Song Two");
  await page.waitForTimeout(900);
  await revealAll(page);
  await expect(chips(page)).toHaveText([
    "Apple Music",
    "Spotify",
    "YouTube Music",
  ]);
  expect((await testApi.suggestionCalls()).musiclink).toEqual([source]);
});

test("a rate-limited MusicLink backs off: no chips, no error, no further lookups", async ({
  page,
  testApi,
}) => {
  await seedAll(testApi);
  await testApi.failSuggestions({ musiclink: true, retryAfterSeconds: 600 });
  await addFromSpotify(page);
  await page.waitForTimeout(900);
  await expect(chips(page)).toHaveCount(0);
  await expect(sheet(page).getByRole("alert")).toHaveCount(0);
  expect((await testApi.suggestionCalls()).musiclink).toHaveLength(1);
  await sheet(page).getByLabel("Title").fill("Another Title");
  await page.waitForTimeout(900);
  expect((await testApi.suggestionCalls()).musiclink).toHaveLength(1);
});

type RealAdapter = {
  findLinks(url: string): Promise<{
    links: Record<string, string> | null;
    retryAfterSeconds?: number;
  }>;
};

async function realAdapter(): Promise<RealAdapter> {
  const mod = (await import(
    new URL(
      "../../api/dist/integrations/musiclink/musiclink.real.js",
      import.meta.url,
    ).href
  )) as { RealMusicLinkAdapter: new () => RealAdapter };
  return new mod.RealMusicLinkAdapter();
}

test("musiclink real adapter: first track item, whitelisted https platforms only, 404 and empty data are no match", async () => {
  const adapter = await realAdapter();
  const real = globalThis.fetch;
  const priorKey = process.env.MUSICLINK_API_KEY;
  process.env.MUSICLINK_API_KEY = "test-key";
  const reply = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status });
  try {
    let seen: { url: string; auth: string | null } | null = null;
    globalThis.fetch = (async (
      input: RequestInfo | URL,
      init?: RequestInit,
    ) => {
      seen = {
        url: String(input),
        auth: new Headers(init?.headers).get("authorization"),
      };
      return new Response(
        JSON.stringify({
          success: true,
          data: [
            { type: "album", platforms: { spotify: "https://wrong.test/a" } },
            {
              type: "track",
              title: "T",
              artist: "A",
              isrc: "X",
              platforms: {
                musiclink: "https://musiclink.one/x",
                spotify: "https://open.spotify.com/track/1",
                youtube_music: "https://music.youtube.com/watch?v=1",
                youtube: null,
                apple_music: "http://music.apple.com/insecure",
                deezer: "https://deezer.com/track/1",
              },
            },
          ],
        }),
        { status: 200 },
      );
    }) as typeof fetch;
    const source = "https://open.spotify.com/track/1?si=a b";
    expect(await adapter.findLinks(source)).toEqual({
      links: {
        spotify: "https://open.spotify.com/track/1",
        youtube_music: "https://music.youtube.com/watch?v=1",
      },
    });
    expect(seen).toEqual({
      url: `https://api.musiclink.one/v2/resolve?${new URLSearchParams({ q: source })}`,
      auth: "Bearer test-key",
    });

    globalThis.fetch = reply(200, { success: true, data: [] });
    expect(await adapter.findLinks("https://x.test/a")).toEqual({ links: {} });
    globalThis.fetch = reply(404, { success: false });
    expect(await adapter.findLinks("https://x.test/a")).toEqual({ links: {} });
  } finally {
    globalThis.fetch = real;
    if (priorKey === undefined) delete process.env.MUSICLINK_API_KEY;
    else process.env.MUSICLINK_API_KEY = priorKey;
  }
});

test("musiclink real adapter: 429, other non-2xx, bad payloads and timeouts are silent; no key means no request", async () => {
  const adapter = await realAdapter();
  const real = globalThis.fetch;
  const priorKey = process.env.MUSICLINK_API_KEY;
  process.env.MUSICLINK_API_KEY = "test-key";
  let calls = 0;
  const reply =
    (status: number, body: unknown, headers?: Record<string, string>) =>
    async () => {
      calls++;
      return new Response(JSON.stringify(body), { status, headers });
    };
  try {
    globalThis.fetch = reply(429, {}, { "retry-after": "90" });
    expect(await adapter.findLinks("https://x.test/a")).toEqual({
      links: null,
      retryAfterSeconds: 90,
    });
    globalThis.fetch = reply(429, {});
    expect(await adapter.findLinks("https://x.test/a")).toEqual({
      links: null,
    });
    globalThis.fetch = reply(500, {});
    expect(await adapter.findLinks("https://x.test/a")).toEqual({
      links: null,
    });
    globalThis.fetch = reply(200, ["nope"]);
    expect(await adapter.findLinks("https://x.test/a")).toEqual({
      links: null,
    });
    globalThis.fetch = reply(200, { success: true, data: "nope" });
    expect(await adapter.findLinks("https://x.test/a")).toEqual({
      links: null,
    });
    globalThis.fetch = async () => {
      throw new Error("timeout");
    };
    expect(await adapter.findLinks("https://x.test/a")).toEqual({
      links: null,
    });

    delete process.env.MUSICLINK_API_KEY;
    calls = 0;
    globalThis.fetch = reply(200, { success: true, data: [] });
    expect(await adapter.findLinks("https://x.test/a")).toEqual({
      links: null,
    });
    expect(calls).toBe(0);
  } finally {
    globalThis.fetch = real;
    if (priorKey === undefined) delete process.env.MUSICLINK_API_KEY;
    else process.env.MUSICLINK_API_KEY = priorKey;
  }
});

test("references-only editing shows chips, and a tap saves through Done", async ({
  page,
  testApi,
}) => {
  const source = "https://youtu.be/refonly1";
  await testApi.seedMusicLink(source, {
    spotify: "https://open.spotify.com/track/refonly",
    apple_music: "https://music.apple.com/us/song/refonly",
  });
  const api = await apiAs(testApi, USERS.ava.email);
  await api.post(base, {
    data: {
      title: "Ref Only Song",
      references: [{ label: "Chart", value: source }],
    },
  });
  await openLibrary(page);
  await cards(page).filter({ hasText: "Ref Only Song" }).click();
  const s = sheet(page);
  await s.getByRole("button", { name: "Change references" }).click();
  await expect(chips(page)).toHaveText(["Spotify", "Apple Music"]);
  await chip(page, "Spotify").click();
  await s.getByRole("button", { name: "Done" }).click();
  await expect(s.getByTestId("references-edit")).toHaveCount(0);
  await expect(s.getByTestId("music-provider-button")).toBeVisible();
});

async function viewModeSong(
  testApi: Parameters<typeof apiAs>[0],
  title: string,
  source: string,
) {
  const api = await apiAs(testApi, USERS.ava.email);
  const created = await (
    await api.post(base, {
      data: { title, references: [{ label: "Chart", value: source }] },
    })
  ).json();
  return { api, id: created.id as string };
}

test("view mode shows chips without editing, and a tap saves the reference right away", async ({
  page,
  testApi,
}) => {
  const source = "https://youtu.be/viewmode1";
  const links = {
    spotify: "https://open.spotify.com/track/viewmode",
    apple_music: "https://music.apple.com/us/song/viewmode",
  };
  await testApi.seedMusicLink(source, links);
  // Spotify becomes the lookup source once saved, and resolves to the same links.
  await testApi.seedMusicLink(links.spotify, links);
  const { api, id } = await viewModeSong(testApi, "View Mode Song", source);
  await openLibrary(page);
  await cards(page).filter({ hasText: "View Mode Song" }).click();
  const s = sheet(page);
  await expect(s.getByTestId("references-edit")).toHaveCount(0);
  await expect(chips(page)).toHaveText(["Spotify", "Apple Music"]);
  // Chips share a wrapping row beneath the reference list.
  const list = await s.getByTestId("reference-link").last().boundingBox();
  const first = await chips(page).first().boundingBox();
  expect(first!.y).toBeGreaterThan(list!.y + list!.height - 1);

  // Record which chips are disabled while the save is in flight.
  await page.evaluate(() => {
    const w = window as unknown as { __disabledChips: Set<Element> };
    w.__disabledChips = new Set();
    new MutationObserver((records) => {
      for (const r of records) {
        if (
          r.attributeName === "disabled" &&
          r.oldValue === null &&
          (r.target as Element).matches('[data-testid="suggestion-chip"]')
        )
          w.__disabledChips.add(r.target as Element);
      }
    }).observe(document, {
      attributes: true,
      attributeFilter: ["disabled"],
      attributeOldValue: true,
      subtree: true,
    });
  });
  await chip(page, "Spotify").click();
  await expect(s.getByTestId("music-provider-button")).toBeVisible();
  await expect(chips(page)).toHaveText(["Apple Music"]);
  await expect(s.getByTestId("references-edit")).toHaveCount(0);
  // Both chips (the tapped one and its sibling) were disabled during the save.
  expect(
    await page.evaluate(
      () =>
        (window as unknown as { __disabledChips: Set<Element> }).__disabledChips
          .size,
    ),
  ).toBe(2);
  const stored = await (await api.get(`${base}/${id}`)).json();
  expect(
    stored.references.map((r: { label: string; value: string }) => [
      r.label,
      r.value,
    ]),
  ).toEqual([
    ["Chart", source],
    ["Spotify", "https://open.spotify.com/track/viewmode"],
  ]);
});

test("a failed view mode save shows the error and keeps the chip, then a retry saves", async ({
  page,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "WebKit does not reliably apply page.route fulfills");
  const source = "https://youtu.be/viewmode2";
  await testApi.seedMusicLink(source, {
    spotify: "https://open.spotify.com/track/viewfail",
  });
  await viewModeSong(testApi, "View Fail Song", source);
  await openLibrary(page);
  await cards(page).filter({ hasText: "View Fail Song" }).click();
  const s = sheet(page);
  await expect(chip(page, "Spotify")).toBeVisible();
  // A real 500 with CORS headers, so every engine surfaces it as an API error.
  const failPatch = (route: import("@playwright/test").Route) =>
    route.request().method() === "PATCH"
      ? route.fulfill({
          status: 500,
          contentType: "application/json",
          headers: {
            "access-control-allow-origin": WEB_URL,
            "access-control-allow-credentials": "true",
          },
          body: "{}",
        })
      : route.fallback();
  await page.route("**/bands/*/songs/*", failPatch);
  const failed = page.waitForResponse(
    (r) => r.request().method() === "PATCH" && r.status() === 500,
  );
  await chip(page, "Spotify").click();
  await failed;
  await expect(s.getByRole("alert")).toContainText(
    "Could not save your changes",
  );
  await expect(chip(page, "Spotify")).toBeEnabled();
  await expect(s.getByTestId("music-provider-button")).toHaveCount(0);

  await page.unroute("**/bands/*/songs/*", failPatch);
  await chip(page, "Spotify").click();
  await expect(s.getByTestId("music-provider-button")).toBeVisible();
  await expect(chips(page)).toHaveCount(0);
  await expect(s.getByRole("alert")).toHaveCount(0);
});

test("the pencils are disabled while a view mode chip save is in flight", async ({
  page,
  testApi,
  isMobile,
}) => {
  test.skip(isMobile, "WebKit page.route cannot reliably hold a request");
  const source = "https://youtu.be/viewmode3";
  await testApi.seedMusicLink(source, {
    spotify: "https://open.spotify.com/track/viewhold",
  });
  await viewModeSong(testApi, "View Hold Song", source);
  await openLibrary(page);
  await cards(page).filter({ hasText: "View Hold Song" }).click();
  const s = sheet(page);
  const sectionPencil = s.getByRole("button", { name: "Change references" });
  const headerPencil = s.getByRole("button", { name: "Edit", exact: true });
  await expect(chip(page, "Spotify")).toBeVisible();
  await expect(sectionPencil).toBeEnabled();
  await expect(headerPencil).toBeEnabled();

  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const holdPatch = async (route: import("@playwright/test").Route) => {
    if (route.request().method() !== "PATCH") return route.fallback();
    await held;
    return route.continue();
  };
  await page.route("**/bands/*/songs/*", holdPatch);
  await chip(page, "Spotify").click();
  await expect(sectionPencil).toBeDisabled();
  await expect(headerPencil).toBeDisabled();

  release();
  await expect(s.getByTestId("music-provider-button")).toBeVisible();
  await expect(sectionPencil).toBeEnabled();
  await expect(headerPencil).toBeEnabled();
  await page.unroute("**/bands/*/songs/*", holdPatch);
});

test("skeleton chips hold the row while suggestions load, then give way to chips", async ({
  page,
  testApi,
}) => {
  await seedAll(testApi);
  // A DOM observer records skeletons independent of request timing, which WebKit routing does not control.
  await page.addInitScript(() => {
    const SKELETON = '[data-testid="suggestion-chip-skeleton"]';
    const CHIP = '[data-testid="suggestion-chip"]';
    const w = window as unknown as Record<string, unknown>;
    w.__chipSkeleton = { seen: false, max: 0, chipsAlongside: false };
    new MutationObserver((records) => {
      const state = w.__chipSkeleton as {
        seen: boolean;
        max: number;
        chipsAlongside: boolean;
      };
      const added = records.some((r) =>
        [...r.addedNodes].some(
          (n) =>
            n instanceof Element &&
            (n.matches(SKELETON) || n.querySelector(SKELETON)),
        ),
      );
      const count = document.querySelectorAll(SKELETON).length;
      if (added || count > 0) state.seen = true;
      state.max = Math.max(state.max, count);
      if (count > 0 && document.querySelector(CHIP))
        state.chipsAlongside = true;
    }).observe(document, { childList: true, subtree: true });
  });
  await addFromSpotify(page);
  await expect(chips(page).first()).toBeVisible();
  await expect(sheet(page).getByTestId("suggestion-chip-skeleton")).toHaveCount(
    0,
  );
  const seen = await page.evaluate(
    () =>
      (window as unknown as Record<string, unknown>).__chipSkeleton as {
        seen: boolean;
        max: number;
        chipsAlongside: boolean;
      },
  );
  expect(seen.seen).toBe(true);
  expect(seen.max).toBeGreaterThan(0);
  expect(seen.chipsAlongside).toBe(false);
});

test("no source URL means no skeleton chips", async ({ page, testApi }) => {
  const api = await apiAs(testApi, USERS.ava.email);
  await api.post(base, {
    data: {
      title: "Plain Song",
      references: [{ label: "Chart", value: "https://example.com/chart" }],
    },
  });
  await openLibrary(page);
  await cards(page).filter({ hasText: "Plain Song" }).click();
  const s = sheet(page);
  await s.getByRole("button", { name: "Change references" }).click();
  await expect(s.getByTestId("references-edit")).toBeVisible();
  await expect(s.getByTestId("suggestion-chip-skeleton")).toHaveCount(0);
  await expect(chips(page)).toHaveCount(0);
});

test("chips past two rows hide behind a dots chip that reveals them inline", async ({
  page,
  testApi,
}) => {
  await seedAll(testApi);
  await page.setViewportSize({ width: 300, height: 800 });
  await addFromSpotify(page);
  const s = sheet(page);
  const more = s.getByTestId("suggestion-chips-more");
  await expect(more).toBeVisible();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  const label = (await more.getAttribute("aria-label"))!;
  const hidden = Number(/Show (\d+) more suggestion/.exec(label)![1]);
  // Spotify is already a row, so three suggestions exist in total.
  expect(await chips(page).count()).toBe(3 - hidden);
  // Add row, the visible chips and the dots chip share two rows.
  const tops = async () =>
    new Set(
      await s
        .locator(
          'button:has-text("Add row"), [data-testid="suggestion-chip"], [data-testid="suggestion-chips-more"]',
        )
        .evaluateAll((els) =>
          els.map((e) => Math.round(e.getBoundingClientRect().top)),
        ),
    ).size;
  expect(await tops()).toBeLessThanOrEqual(2);

  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "true");
  await expect(chips(page)).toHaveText([
    "YouTube Music",
    "YouTube",
    "Apple Music",
  ]);
  expect(await tops()).toBeGreaterThan(2);
  await more.click();
  await expect(more).toHaveAttribute("aria-expanded", "false");
  expect(await chips(page).count()).toBe(3 - hidden);
});
