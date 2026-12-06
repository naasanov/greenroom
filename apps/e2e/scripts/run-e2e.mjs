// `test:e2e` entry point. Refuses unfiltered local runs, then runs Playwright (or, with
// --root, the turbo build + test:e2e pipeline from the repo root) with the same args.
import { spawn } from "node:child_process";
import console from "node:console";
import process from "node:process";
import { fileURLToPath, URL } from "node:url";
import { decide } from "./e2e-guard.mjs";

const argv = process.argv.slice(2);
const root = argv[0] === "--root";
const decision = decide(root ? argv.slice(1) : argv);
if (!decision.ok) {
  console.error(decision.message);
  process.exit(2);
}

const [cmd, cmdArgs, cwd] = root
  ? [
      fileURLToPath(
        new URL("../../../scripts/build-locked.sh", import.meta.url),
      ),
      [
        "turbo",
        "run",
        "test:e2e",
        ...(decision.args.length ? ["--", ...decision.args] : []),
      ],
      fileURLToPath(new URL("../../../", import.meta.url)),
    ]
  : ["playwright", ["test", ...decision.args], process.cwd()];

const child = spawn(cmd, cmdArgs, { stdio: "inherit", cwd });
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => child.kill(sig));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
