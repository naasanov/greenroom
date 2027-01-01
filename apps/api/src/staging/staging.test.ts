import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildChangelog,
  computeLiveKey,
  type RawPr,
  type RawRepoData,
} from "../integrations/github/github-repo.mapping.js";
import { parseStagedPrs } from "@greenroom/shared";
import { TtlCache } from "./staging.cache.js";

const commit = (sha: string, authoredAt: string, parentCount = 1) => ({
  sha,
  summary: `msg ${sha}`,
  authoredAt,
  parentCount,
});

const pr = (n: number, over: Partial<RawPr> = {}): RawPr => ({
  number: n,
  title: `PR ${n}`,
  url: `https://x/pull/${n}`,
  headSha: `sha${n}`,
  isCrossRepository: false,
  stagingState: "success",
  issues: [
    {
      number: n * 10,
      title: `Issue ${n}`,
      url: "u",
      labels: ["factory:in-staging"],
    },
  ],
  commits: [commit(`c${n}`, `2026-01-0${n}T00:00:00Z`)],
  ...over,
});

const raw = (over: Partial<RawRepoData> = {}): RawRepoData => ({
  prs: [],
  mainHistory: [],
  onMain: [],
  ...over,
});

describe("buildChangelog", () => {
  it("lists every same-repo PR with an in-staging issue", () => {
    const out = buildChangelog(
      raw({
        prs: [
          pr(1),
          pr(2, { stagingState: "pending" }),
          pr(3, { stagingState: null }),
          pr(4, { isCrossRepository: true }),
          pr(5, {
            issues: [{ number: 1, title: "t", url: "u", labels: ["bug"] }],
          }),
          pr(6, { issues: [] }),
        ],
      }),
    );
    assert.deepEqual(
      out.groups.map((g) => [g.pr.number, g.status]),
      [
        [3, "updating"],
        [2, "updating"],
        [1, "live"],
      ],
    );
  });

  it("marks failed and skipped heads off, with the status text", () => {
    const out = buildChangelog(
      raw({
        prs: [
          pr(1, {
            stagingState: "failure",
            stagingDescription: "skipped: conflicts with #2 in a.ts",
          }),
          pr(2, {
            stagingState: "success",
            stagingDescription: "live on staging",
          }),
          pr(3, { stagingState: "error" }),
          pr(4, { stagingState: "pending", stagingDescription: "deploying" }),
        ],
      }),
    );
    const by = new Map(
      out.groups.map((g) => [g.pr.number, [g.status, g.statusReason]]),
    );
    assert.deepEqual(by.get(1), ["off", "skipped: conflicts with #2 in a.ts"]);
    assert.deepEqual(by.get(2), ["live", null]);
    assert.deepEqual(by.get(3), ["off", null]);
    assert.deepEqual(by.get(4), ["updating", null]);
  });

  it("keys the live set on live heads only", () => {
    const live = buildChangelog(raw({ prs: [pr(1)] }));
    for (const stagingState of [null, "pending", "failure", "error"]) {
      const out = buildChangelog(
        raw({ prs: [pr(1), pr(2, { stagingState })] }),
      );
      assert.equal(out.groups.length, 2);
      assert.equal(out.liveKey, live.liveKey, String(stagingState));
    }
    assert.notEqual(
      buildChangelog(raw({ prs: [pr(1), pr(2)] })).liveKey,
      live.liveKey,
    );
  });

  it("orders groups and commits newest first and drops merge commits", () => {
    const out = buildChangelog(
      raw({
        prs: [
          pr(1, {
            commits: [
              commit("a", "2026-01-01T00:00:00Z"),
              commit("m", "2026-01-09T00:00:00Z", 2),
              commit("b", "2026-01-03T00:00:00Z"),
            ],
          }),
          pr(2, { commits: [commit("c", "2026-01-05T00:00:00Z")] }),
        ],
      }),
    );
    assert.deepEqual(
      out.groups.map((g) => g.pr.number),
      [2, 1],
    );
    assert.deepEqual(
      out.groups[1].commits.map((c) => c.sha),
      ["b", "a"],
    );
    assert.equal(out.groups[1].commits[0].summary, "msg b");
  });

  it("picks the newest successful main commit and caps onMain", () => {
    const hist = [
      { ...commit("m3", "2026-02-03T00:00:00Z"), stagingState: "pending" },
      { ...commit("m2", "2026-02-02T00:00:00Z"), stagingState: "success" },
      { ...commit("m1", "2026-02-01T00:00:00Z"), stagingState: "success" },
    ];
    const many = Array.from({ length: 40 }, (_, i) =>
      commit(`o${i}`, new Date(Date.UTC(2026, 2, 1, 0, i)).toISOString()),
    );
    const out = buildChangelog(raw({ mainHistory: hist, onMain: many }));
    assert.equal(out.liveMainSha, "m2");
    assert.equal(out.onMain.length, 30);
    assert.equal(out.onMain[0].sha, "o39");
    assert.equal(buildChangelog(raw()).liveMainSha, null);
  });

  it("stamps fetchedAt from the supplied clock", () => {
    const now = new Date("2026-03-01T00:00:00Z");
    assert.equal(buildChangelog(raw(), now).fetchedAt, now.toISOString());
  });
});

describe("buildChangelog deploying", () => {
  const main = (stagingState: string | null) => [
    { ...commit("m1", "2026-01-09T00:00:00Z"), stagingState },
  ];

  it("is true when a staged PR head has no status yet", () => {
    const out = buildChangelog(
      raw({
        prs: [pr(1, { stagingState: null })],
        mainHistory: main("success"),
      }),
    );
    assert.equal(out.deploying, true);
  });

  it("is true when a staged PR head is pending", () => {
    const out = buildChangelog(
      raw({
        prs: [pr(1), pr(2, { stagingState: "pending" })],
        mainHistory: main("success"),
      }),
    );
    assert.equal(out.deploying, true);
  });

  it("is false when everything is success", () => {
    const out = buildChangelog(
      raw({ prs: [pr(1), pr(2)], mainHistory: main("success") }),
    );
    assert.equal(out.deploying, false);
  });

  it("ignores failed PRs and PRs that are not staged", () => {
    const out = buildChangelog(
      raw({
        prs: [
          pr(1),
          pr(2, { stagingState: "failure" }),
          pr(3, { stagingState: "error" }),
          pr(4, { stagingState: null, isCrossRepository: true }),
          pr(5, { stagingState: null, issues: [] }),
        ],
        mainHistory: main("success"),
      }),
    );
    assert.equal(out.deploying, false);
  });

  it("is true when the newest main commit has no status or is pending", () => {
    assert.equal(
      buildChangelog(raw({ prs: [pr(1)], mainHistory: main(null) })).deploying,
      true,
    );
    assert.equal(
      buildChangelog(raw({ mainHistory: main("pending") })).deploying,
      true,
    );
  });
});

describe("computeLiveKey", () => {
  it("is order independent, short, and changes with the live set", () => {
    const a = computeLiveKey(
      [
        { number: 1, headSha: "x" },
        { number: 2, headSha: "y" },
      ],
      "m",
    );
    const b = computeLiveKey(
      [
        { number: 2, headSha: "y" },
        { number: 1, headSha: "x" },
      ],
      "m",
    );
    assert.equal(a, b);
    assert.equal(a.length, 16);
    assert.notEqual(a, computeLiveKey([{ number: 1, headSha: "x2" }], "m"));
    assert.notEqual(a, computeLiveKey([], null));
  });
});

describe("parseStagedPrs", () => {
  it("parses pairs and skips malformed entries", () => {
    assert.deepEqual(parseStagedPrs("12:abc123, 7:DEF456,bad,:x,3:"), [
      { number: 12, sha: "abc123" },
      { number: 7, sha: "DEF456" },
    ]);
    assert.deepEqual(parseStagedPrs(undefined), []);
    assert.deepEqual(parseStagedPrs(""), []);
  });
});

describe("TtlCache", () => {
  const setup = () => {
    let t = 0;
    let calls = 0;
    let fail = false;
    const cache = new TtlCache(
      async () => {
        calls++;
        if (fail) throw new Error("boom");
        return calls;
      },
      () => t,
    );
    return {
      cache,
      calls: () => calls,
      advance: (ms: number) => (t += ms),
      setFail: (v: boolean) => (fail = v),
    };
  };

  it("serves from cache for 30s then refetches", async () => {
    const s = setup();
    assert.equal(await s.cache.get(), 1);
    s.advance(29_000);
    assert.equal(await s.cache.get(), 1);
    s.advance(1_000);
    assert.equal(await s.cache.get(), 2);
  });

  it("reloads past a fresh value and rejects instead of serving it", async () => {
    const s = setup();
    await s.cache.get();
    assert.equal(await s.cache.reload(), 2);
    assert.equal(await s.cache.get(), 2);
    s.setFail(true);
    await assert.rejects(() => s.cache.reload(), /boom/);
    assert.equal(await s.cache.get(), 2);
  });

  it("shares one in-flight fetch between concurrent callers", async () => {
    const s = setup();
    const [a, b] = await Promise.all([s.cache.get(), s.cache.get()]);
    assert.equal(a, b);
    assert.equal(s.calls(), 1);
  });

  it("does not cache a load that was running when clear was called", async () => {
    let release!: (v: number) => void;
    let calls = 0;
    const cache = new TtlCache<number>(() => {
      calls++;
      return calls === 1
        ? new Promise<number>((r) => (release = r))
        : Promise.resolve(2);
    });
    const first = cache.get();
    cache.clear();
    release(1);
    assert.equal(await first, 1);
    assert.equal(await cache.get(), 2);
    assert.equal(calls, 2);
  });

  it("serves a value under 10 minutes old on error, then throws", async () => {
    const s = setup();
    await s.cache.get();
    s.setFail(true);
    s.advance(5 * 60_000);
    assert.equal(await s.cache.get(), 1);
    s.advance(5 * 60_000);
    await assert.rejects(() => s.cache.get(), /boom/);
  });

  it("throws on error with nothing cached", async () => {
    const s = setup();
    s.setFail(true);
    await assert.rejects(() => s.cache.get(), /boom/);
  });
});

describe("changelog openPath", () => {
  const issue = (
    body: string | null | undefined,
    openPath?: string | null,
  ) => ({
    number: 10,
    title: "t",
    url: "u",
    labels: ["factory:in-staging"],
    body,
    openPath,
  });
  const open = (i: ReturnType<typeof issue>) =>
    buildChangelog(raw({ prs: [pr(1, { issues: [i] })] })).groups[0].issues[0]
      .openPath;
  const section = (t: string) =>
    `<!-- greenroom-staging-link v1 -->\n${t}\n<!-- /greenroom-staging-link -->`;

  it("reads a safe link from the issue body", () => {
    assert.equal(
      open(issue(section("[Open](/songs/1?file=2)"))),
      "/songs/1?file=2",
    );
  });

  it("drops unsafe links and missing sections", () => {
    assert.equal(open(issue(section("[x](https://evil.example)"))), null);
    assert.equal(open(issue(section("[x](//evil.example)"))), null);
    assert.equal(open(issue("no section")), null);
    assert.equal(open(issue(null)), null);
    assert.equal(open(issue(undefined)), null);
  });

  it("uses a preset openPath when there is no body", () => {
    assert.equal(open(issue(undefined, "/songs/9")), "/songs/9");
  });
});

describe("changelog slug", () => {
  const slugOf = (labels: string[]) =>
    buildChangelog(
      raw({
        prs: [
          pr(1, {
            issues: [{ number: 10, title: "t", url: "u", labels }],
          }),
        ],
      }),
    ).groups[0].issues[0].slug;

  it("reads the slug from the slug: label", () => {
    assert.equal(
      slugOf(["factory:in-staging", "slug:greenroom.files-bulk-actions"]),
      "greenroom.files-bulk-actions",
    );
  });

  it("is null without a slug label or with an empty one", () => {
    assert.equal(slugOf(["factory:in-staging"]), null);
    assert.equal(slugOf(["factory:in-staging", "slug:"]), null);
    assert.equal(slugOf(["factory:in-staging", "slug:   "]), null);
  });

  it("matches the prefix case-insensitively and trims the value", () => {
    assert.equal(
      slugOf(["factory:in-staging", "Slug:greenroom.a"]),
      "greenroom.a",
    );
    assert.equal(
      slugOf(["factory:in-staging", "SLUG:  greenroom.b  "]),
      "greenroom.b",
    );
  });

  it("picks the first slug label in sorted order", () => {
    assert.equal(
      slugOf([
        "factory:in-staging",
        "slug:greenroom.zeta",
        "slug:greenroom.alpha",
      ]),
      "greenroom.alpha",
    );
    assert.equal(
      slugOf(["factory:in-staging", "slug:", "slug:greenroom.b"]),
      "greenroom.b",
    );
  });

  it("rejects values with invalid characters or length", () => {
    assert.equal(slugOf(["factory:in-staging", "slug:has space"]), null);
    assert.equal(slugOf(["factory:in-staging", "slug:-leading"]), null);
    assert.equal(slugOf(["factory:in-staging", "slug:a/b"]), null);
    assert.equal(slugOf(["factory:in-staging", "slug:<b>x</b>"]), null);
    assert.equal(
      slugOf(["factory:in-staging", "slug:" + "a".repeat(61)]),
      null,
    );
    assert.equal(
      slugOf(["factory:in-staging", "slug:" + "a".repeat(60)]),
      "a".repeat(60),
    );
  });
});
