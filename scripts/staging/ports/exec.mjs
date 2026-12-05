// Process helper shared by the ports.
import { execFileSync } from "node:child_process";

/** Runs a command and returns its stdout; output is captured, never inherited. */
export function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 1 << 28,
    stdio: ["ignore", "pipe", "pipe"],
    ...opts,
  });
}
