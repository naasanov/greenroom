// @ts-check
// Plain ESM on purpose: the staging scripts import this file from a checkout with no
// install or build, and the api gets it compiled through @greenroom/shared.

/** Issue label that puts the PR closing it in the staged set. */
export const STAGING_LABEL = "factory:in-staging";

/**
 * Parses "<number>:<sha>,..." pairs, skipping malformed entries.
 * @param {string | undefined} raw
 * @returns {{ number: number, sha: string }[]}
 */
export function parseStagedPrs(raw) {
  const out = [];
  for (const part of (raw ?? "").split(",")) {
    const m = /^\s*(\d+):([0-9a-fA-F]+)\s*$/.exec(part);
    if (m) out.push({ number: Number(m[1]), sha: m[2] });
  }
  return out;
}

/**
 * PR numbers of the same list, as the deploy driver reads it. Looser than parseStagedPrs:
 * any entry that starts with an integer counts, with or without a valid sha.
 * @param {string | undefined} raw
 * @returns {number[]}
 */
export function stagedPrNumbers(raw) {
  return (raw ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => Number.parseInt(s.split(":")[0], 10))
    .filter(Number.isInteger);
}
