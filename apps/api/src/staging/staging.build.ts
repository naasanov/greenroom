import { parseStagedPrs, type StagingBuild } from "@greenroom/shared";

export function readBuild(env: NodeJS.ProcessEnv = process.env): StagingBuild {
  return {
    sha: env.BUILD_SHA || null,
    stagedPrs: parseStagedPrs(env.STAGED_PRS),
  };
}
