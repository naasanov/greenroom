import type { StagingBuild } from "@greenroom/shared";

/** Parses "<number>:<sha>,..." pairs, skipping malformed entries. */
export function parseStagedPrs(
  raw: string | undefined,
): StagingBuild["stagedPrs"] {
  const out: StagingBuild["stagedPrs"] = [];
  for (const part of (raw ?? "").split(",")) {
    const m = /^\s*(\d+):([0-9a-fA-F]+)\s*$/.exec(part);
    if (m) out.push({ number: Number(m[1]), sha: m[2] });
  }
  return out;
}

export function readBuild(env: NodeJS.ProcessEnv = process.env): StagingBuild {
  return {
    sha: env.BUILD_SHA || null,
    stagedPrs: parseStagedPrs(env.STAGED_PRS),
  };
}
