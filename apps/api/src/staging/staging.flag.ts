/** True only on the staging deploys, which set STAGING=1. */
export function isStaging(): boolean {
  return process.env.STAGING === "1";
}
