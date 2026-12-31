// Decides whether `test:e2e` may start. Without CI, the factory needs E2E_LOCAL=1 and every
// run needs a spec filter or --grep. Flags and their separate values are not filters.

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

/** Splits the args into spec filters, project names and the grep pattern. */
export function parseSpecArgs(args) {
  const found = { filters: [], projects: [], grep: undefined };
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const bare = () => i + 1 < args.length && !args[i + 1].startsWith("-");
    if (GREP_FLAGS.has(arg)) found.grep = args[++i] ?? "";
    else if (arg.startsWith("--grep=")) found.grep = arg.slice(7);
    else if (/^-g./.test(arg)) found.grep = arg.slice(2);
    else if (arg.startsWith("--project="))
      found.projects.push(arg.slice("--project=".length));
    else if (VARIADIC_FLAGS.has(arg))
      while (bare()) found.projects.push(args[++i]);
    else if (arg.startsWith("-")) {
      if (VALUE_FLAGS.has(arg) && bare()) i++;
    } else found.filters.push(arg);
  }
  return found;
}

/** True when the args name a spec path filter or a grep. */
export function hasSpecFilter(args) {
  const { filters, grep } = parseSpecArgs(args);
  return filters.length > 0 || grep !== undefined;
}

const shellWord = (word) =>
  /^[\w./:=-]+$/.test(word) ? word : `'${word.replaceAll("'", `'\\''`)}'`;

/** The `test:e2e:ci` command that runs the same specs in GitHub Actions. */
export function ciCommand(args, env = process.env) {
  const { filters, projects, grep } = parseSpecArgs(args);
  const words = filters.length || grep !== undefined ? filters : ["<area>-"];
  const names = new Set(projects);
  const project = names.size > 1 ? "both" : projects[0];
  return [
    "pnpm test:e2e:ci --",
    ...words.map((w) => (w === "<area>-" ? w : shellWord(w))),
    ...(project ? [`--project=${project}`] : []),
    ...(grep !== undefined ? ["-g", shellWord(grep)] : []),
    ...(env.NEXT_PUBLIC_STAGING === "1" ? ["--staging"] : []),
  ].join(" ");
}

/** Returns { ok, args, message } for the raw args and environment. */
export function decide(argv, env = process.env) {
  const args = normalizeArgs(argv);
  if (env.CI || args.some((a) => INFO_FLAGS.has(a))) return { ok: true, args };
  if (env.FACTORY === "1" && env.E2E_LOCAL !== "1") {
    return {
      ok: false,
      args,
      message:
        "test:e2e refused: the factory runs specs in GitHub Actions. Commit, push, then run:\n" +
        `  ${ciCommand(args, env)}\n` +
        "Set E2E_LOCAL=1 to run here anyway.",
    };
  }
  if (hasSpecFilter(args)) return { ok: true, args };
  return {
    ok: false,
    args,
    message:
      "test:e2e refused: no spec filter or --grep, and CI is unset, so this would start the full suite.\n" +
      "CI runs the full suite. Run targeted specs plus smoke from the repo root:\n" +
      `  ${USAGE}`,
  };
}
