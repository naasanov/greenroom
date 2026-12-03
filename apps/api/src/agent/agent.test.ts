import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { agentAccess, agentBandId, isAgentTestBand } from "./agent.config.js";
import {
  signAgentSession,
  verifyAgentSession,
  verifyBearer,
} from "./agent.credentials.js";
import { AGENT_ROUTES, isAgentRouteAllowed } from "./agent-routes.js";
import { listExpressRoutes } from "./agent-introspect.js";

const BAND = "00000000-0000-4000-8000-0000000000a1";
const USER = "00000000-0000-4000-8000-0000000000b1";
const TOKEN = "t".repeat(40);
const KEYS = [
  "STAGING",
  "STAGING_AGENT_TOKEN",
  "STAGING_AGENT_BAND_ID",
  "STAGING_AGENT_USER_ID",
];
const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));

function setEnv(env: Record<string, string | undefined>): void {
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(env))
    if (v !== undefined) process.env[k] = v;
}
const good = {
  STAGING: "1",
  STAGING_AGENT_TOKEN: TOKEN,
  STAGING_AGENT_BAND_ID: BAND,
  STAGING_AGENT_USER_ID: USER,
};

afterEach(() => {
  for (const k of KEYS) {
    if (saved[k] === undefined) delete process.env[k];
    else process.env[k] = saved[k];
  }
});

describe("agent config", () => {
  it("is enabled only with STAGING, a long token and uuid ids", () => {
    setEnv(good);
    assert.equal(agentAccess().enabled, true);
    setEnv({ ...good, STAGING: undefined });
    assert.equal(agentAccess().enabled, false);
    setEnv({ ...good, STAGING: "0" });
    assert.equal(agentAccess().enabled, false);
    setEnv({ ...good, STAGING_AGENT_TOKEN: "short" });
    assert.equal(agentAccess().enabled, false);
    setEnv({ ...good, STAGING_AGENT_TOKEN: undefined });
    assert.equal(agentAccess().enabled, false);
    setEnv({ ...good, STAGING_AGENT_BAND_ID: "nope" });
    assert.equal(agentAccess().enabled, false);
    setEnv({ ...good, STAGING_AGENT_USER_ID: "nope" });
    assert.equal(agentAccess().enabled, false);
  });

  it("never puts the token in the disabled reason", () => {
    for (const bad of [
      { ...good, STAGING_AGENT_BAND_ID: "x" },
      { ...good, STAGING: undefined },
      { ...good, STAGING_AGENT_TOKEN: "s".repeat(10) },
    ]) {
      setEnv(bad);
      const a = agentAccess();
      assert.equal(a.enabled, false);
      if (!a.enabled)
        assert.ok(!a.reason.includes(bad.STAGING_AGENT_TOKEN ?? "\0"));
    }
  });

  it("exposes the band id on staging regardless of the token", () => {
    setEnv({ STAGING: "1", STAGING_AGENT_BAND_ID: BAND });
    assert.equal(agentBandId(), BAND);
    assert.equal(isAgentTestBand(BAND), true);
    assert.equal(
      isAgentTestBand("00000000-0000-4000-8000-0000000000ff"),
      false,
    );
    setEnv({ STAGING_AGENT_BAND_ID: BAND });
    assert.equal(agentBandId(), null);
    assert.equal(isAgentTestBand(BAND), false);
  });
});

describe("agent credentials", () => {
  it("verifies the bearer token", () => {
    assert.equal(verifyBearer(`Bearer ${TOKEN}`, TOKEN), true);
    assert.equal(verifyBearer(`Bearer ${TOKEN}x`, TOKEN), false);
    assert.equal(verifyBearer(undefined, TOKEN), false);
    assert.equal(verifyBearer(TOKEN, TOKEN), false);
  });

  it("signs sessions that verify for exactly one hour", () => {
    const now = 1_000_000_000_000;
    const { value, expiresAt } = signAgentSession(TOKEN, now);
    assert.equal(expiresAt, now + 3_600_000);
    assert.equal(verifyAgentSession(value, TOKEN, now), true);
    assert.equal(verifyAgentSession(value, TOKEN, now + 3_599_999), true);
  });

  it("rejects expired, wrong-key, tampered and too-far-ahead sessions", () => {
    const now = 1_000_000_000_000;
    const { value } = signAgentSession(TOKEN, now);
    assert.equal(verifyAgentSession(value, TOKEN, now + 3_600_000), false);
    assert.equal(verifyAgentSession(value, "k".repeat(40), now), false);
    const parts = value.split(".");
    const sig = parts[3]!;
    const flipped = (sig[0] === "A" ? "B" : "A") + sig.slice(1);
    assert.equal(
      verifyAgentSession([...parts.slice(0, 3), flipped].join("."), TOKEN, now),
      false,
    );
    // An expiry more than an hour ahead is refused even with a valid signature.
    const far = signAgentSession(TOKEN, now + 3_600_000).value;
    assert.equal(verifyAgentSession(far, TOKEN, now), false);
    assert.equal(verifyAgentSession("agent1.1.2", TOKEN, now), false);
    assert.equal(verifyAgentSession("plain", TOKEN, now), false);
  });
});

describe("agent routes", () => {
  const q = (
    method: string,
    pattern: string | undefined,
    params: Record<string, unknown> = {},
    body: unknown = {},
  ) => ({ method, pattern, params, body });

  it("allows a band route only for the agent band", () => {
    const p = "/bands/:bandId/songs";
    assert.equal(
      isAgentRouteAllowed(q("GET", p, { bandId: BAND }), BAND),
      true,
    );
    assert.equal(
      isAgentRouteAllowed(
        q("GET", p, { bandId: "00000000-0000-4000-8000-0000000000ff" }),
        BAND,
      ),
      false,
    );
    assert.equal(isAgentRouteAllowed(q("GET", p, {}), BAND), false);
  });

  it("refuses unknown routes, wrong methods and a missing pattern", () => {
    assert.equal(isAgentRouteAllowed(q("GET", "/nope"), BAND), false);
    assert.equal(
      isAgentRouteAllowed(
        q("PATCH", "/bands/:bandId/members/:userId", { bandId: BAND }),
        BAND,
      ),
      false,
    );
    assert.equal(isAgentRouteAllowed(q("GET", undefined), BAND), false);
    assert.equal(isAgentRouteAllowed(q("GET", "/auth/me"), null), false);
  });

  it("checks the body of the current-band shell route", () => {
    const p = "/me/current-band";
    assert.equal(
      isAgentRouteAllowed(q("PUT", p, {}, { bandId: BAND }), BAND),
      true,
    );
    assert.equal(
      isAgentRouteAllowed(
        q("PUT", p, {}, { bandId: "00000000-0000-4000-8000-0000000000ff" }),
        BAND,
      ),
      false,
    );
    assert.equal(isAgentRouteAllowed(q("PUT", p), BAND), false);
    assert.equal(isAgentRouteAllowed(q("GET", "/auth/me"), BAND), true);
  });

  it("keeps excluded-by-name routes off the allowlist", () => {
    const banned = [
      "picker",
      "link-folder",
      "invite",
      "upload-links",
      "integrations/google/",
      "calendar-feed",
      "feedback",
      "chords",
      "__test__",
    ];
    for (const r of AGENT_ROUTES) {
      const full = r.path;
      if (full === "/bands/:bandId/integrations/google/drive/status") continue;
      for (const b of banned)
        assert.ok(!full.includes(b), `${r.method} ${full}`);
    }
    assert.ok(
      !AGENT_ROUTES.some(
        (r) => r.method === "DELETE" && r.path === "/bands/:bandId",
      ),
    );
  });
});

describe("listExpressRoutes", () => {
  it("expands array paths, skips head and options, and walks nested stacks", () => {
    const route = (path: unknown, methods: string[]) => ({
      route: {
        path,
        methods: Object.fromEntries(methods.map((m) => [m, true])),
      },
    });
    const routes = listExpressRoutes({
      router: {
        stack: [
          route(["/a", "/a/:id"], ["get", "head"]),
          { handle: { stack: [route("/b", ["post", "options"])] } },
        ],
      },
    });
    assert.deepEqual(routes, [
      { method: "GET", path: "/a" },
      { method: "GET", path: "/a/:id" },
      { method: "POST", path: "/b" },
    ]);
  });
});
