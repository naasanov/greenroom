import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readAppleMusicConfig, signDeveloperToken } from "./developer-token.js";

const pair = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
const encode = (pem: string | Buffer) => Buffer.from(pem).toString("base64");
const pkcs8 = (key: typeof pair.privateKey) =>
  encode(key.export({ type: "pkcs8", format: "pem" }));

const ENV = {
  APPLE_MUSIC_KEY_B64: pkcs8(pair.privateKey),
  APPLE_MUSIC_KEY_ID: "KEYID12345",
  APPLE_MUSIC_TEAM_ID: "TEAMID1234",
};

const decode = (part: string) =>
  JSON.parse(Buffer.from(part, "base64url").toString("utf8")) as unknown;

test("signs a one hour ES256 token, limited to an origin when given one", () => {
  const config = readAppleMusicConfig(ENV);
  assert.ok(config);
  const token = signDeveloperToken(config, {
    nowMs: 1_000_000_500,
    origin: "https://app.example",
  });
  const [header, claims, signature] = token.split(".") as [
    string,
    string,
    string,
  ];
  assert.deepEqual(decode(header), { alg: "ES256", kid: "KEYID12345" });
  assert.deepEqual(decode(claims), {
    iss: "TEAMID1234",
    iat: 1_000_000,
    exp: 1_003_600,
    origin: ["https://app.example"],
  });
  assert.ok(
    verify(
      "sha256",
      Buffer.from(`${header}.${claims}`),
      { key: pair.publicKey, dsaEncoding: "ieee-p1363" },
      Buffer.from(signature, "base64url"),
    ),
  );
  const server = signDeveloperToken(config, { nowMs: 0 });
  assert.equal("origin" in (decode(server.split(".")[1]!) as object), false);
});

test("missing or malformed settings give no config", () => {
  const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const p384 = generateKeyPairSync("ec", { namedCurve: "secp384r1" });
  const bad: Partial<typeof ENV>[] = [
    { APPLE_MUSIC_KEY_B64: "" },
    { APPLE_MUSIC_KEY_ID: "" },
    { APPLE_MUSIC_TEAM_ID: "" },
    { APPLE_MUSIC_KEY_ID: "short" },
    { APPLE_MUSIC_TEAM_ID: "not an id!" },
    { APPLE_MUSIC_KEY_B64: encode("not a key") },
    { APPLE_MUSIC_KEY_B64: ENV.APPLE_MUSIC_KEY_B64.slice(0, 80) },
    { APPLE_MUSIC_KEY_B64: pkcs8(rsa.privateKey) },
    { APPLE_MUSIC_KEY_B64: pkcs8(p384.privateKey) },
  ];
  for (const change of bad) {
    assert.equal(readAppleMusicConfig({ ...ENV, ...change }), null);
  }
});
