import { createPrivateKey, sign, type KeyObject } from "node:crypto";

export interface AppleMusicConfig {
  key: KeyObject;
  keyId: string;
  teamId: string;
}

export const DEVELOPER_TOKEN_TTL_SECONDS = 60 * 60;

const APPLE_ID = /^[A-Z0-9]{10}$/;

/** Null unless all three values are present and the key is an EC P-256 private key. */
export function readAppleMusicConfig(
  env: NodeJS.ProcessEnv = process.env,
): AppleMusicConfig | null {
  const encoded = env.APPLE_MUSIC_KEY_B64?.trim();
  const keyId = env.APPLE_MUSIC_KEY_ID?.trim();
  const teamId = env.APPLE_MUSIC_TEAM_ID?.trim();
  if (!encoded || !keyId || !teamId) return null;
  if (!APPLE_ID.test(keyId) || !APPLE_ID.test(teamId)) return null;
  try {
    const key = createPrivateKey(
      Buffer.from(encoded, "base64").toString("utf8"),
    );
    if (
      key.asymmetricKeyType !== "ec" ||
      key.asymmetricKeyDetails?.namedCurve !== "prime256v1"
    )
      return null;
    return { key, keyId, teamId };
  } catch {
    // The error can quote key material, so it is dropped.
    return null;
  }
}

const encode = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** An ES256 developer token. `origin` limits it to requests sent from that web origin. */
export function signDeveloperToken(
  config: AppleMusicConfig,
  options: { nowMs: number; origin?: string },
): string {
  const iat = Math.floor(options.nowMs / 1000);
  const input = [
    encode({ alg: "ES256", kid: config.keyId }),
    encode({
      iss: config.teamId,
      iat,
      exp: iat + DEVELOPER_TOKEN_TTL_SECONDS,
      ...(options.origin ? { origin: [options.origin] } : {}),
    }),
  ].join(".");
  const signature = sign("sha256", Buffer.from(input), {
    key: config.key,
    dsaEncoding: "ieee-p1363",
  });
  return `${input}.${signature.toString("base64url")}`;
}
