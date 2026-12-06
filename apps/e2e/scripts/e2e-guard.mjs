// Decides whether `test:e2e` may start. Without CI, a run needs a spec filter or --grep.
// Flags alone (including their separate values) never count as a filter.

import process from "node:process";

// Flags whose next token is a value (the optional-value ones also swallow a following word).
const VALUE_FLAGS = new Set([
  "--add-reporter",
  "--browser",
  "-c",
  "--config",
  "--debug",
  "--global-timeout",
  "-G",
  "--grep-invert",
  "--last-failed-file",
  "--max-failures",
  "--only-changed",
  "--output",
  "--repeat-each",
  "--reporter",
  "--retries",
  "--run-agents",
  "--shard",
  "--shuffle",
  "--test-list",
  "--test-list-invert",
  "--timeout",
  "--trace",
  "--tsconfig",
  "--ui-host",
  "--ui-port",
  "-u",
  "--update-snapshots",
  "--update-source-method",
  "-j",
  "--workers",
]);
const GREP_FLAGS = new Set(["-g", "--grep"]);
// `--project a b` takes every following bare word as a project name.
const VARIADIC_FLAGS = new Set(["--project"]);
const INFO_FLAGS = new Set(["--list", "-h", "--help"]);

export const USAGE = "pnpm test:e2e -- <area>- smoke.spec";

/** Drops `--` separators (Playwright would treat everything after one as a non-filter). */
export function normalizeArgs(argv) {
  return argv.filter((arg) => arg !== "--");
}

/** True when the args name a spec path filter or a grep. */
export function hasSpecFilter(args) {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (GREP_FLAGS.has(arg) || arg.startsWith("--grep=") || /^-g./.test(arg))
      return true;
    if (arg.startsWith("-")) {
      if (arg.includes("=")) continue;
      const bare = (a) =>
        i + 1 < args.length && !args[i + 1].startsWith("-") && a;
      if (VALUE_FLAGS.has(arg) && bare(true)) i++;
      else if (VARIADIC_FLAGS.has(arg)) while (bare(true)) i++;
      continue;
    }
    return true;
  }
  return false;
}

/** Returns { ok, args, message } for the raw args and environment. */
export function decide(argv, env = process.env) {
  const args = normalizeArgs(argv);
  if (env.CI || args.some((a) => INFO_FLAGS.has(a)) || hasSpecFilter(args)) {
    return { ok: true, args };
  }
  return {
    ok: false,
    args,
    message:
      "test:e2e refused: no spec filter or --grep, and CI is unset, so this would start the full suite.\n" +
      "CI runs the full suite. Run targeted specs plus smoke from the repo root:\n" +
      `  ${USAGE}`,
  };
}
