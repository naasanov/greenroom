// Fly port: flyctl calls and HTTP requests to the staging apps. Single calls, no retries.
import { execFileSync } from "node:child_process";
import { run } from "./exec.mjs";

export function createFly({
  cwd,
  exec = run,
  execInherit = execFileSync,
  fetch = (url, init) => globalThis.fetch(url, init),
}) {
  return {
    sshConsole: (app, command) =>
      exec("flyctl", ["ssh", "console", "--app", app, "-C", command], {
        timeout: 120000,
      }),
    /** Throws, with stdout and stderr on the error, when the app is not readable. */
    status(app) {
      exec("flyctl", ["status", "--app", app, "--json"]);
    },
    releases: (app) =>
      exec("flyctl", ["releases", "--app", app, "--image", "--json"], {
        timeout: 60000,
      }),
    /** Runs a `flyctl deploy` from the merged tree, streaming its output. */
    deploy(args) {
      execInherit("flyctl", args, { cwd, stdio: "inherit" });
    },
    request: (url, init) => fetch(url, init),
  };
}
