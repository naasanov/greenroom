// Tree port: files of the merged tree, and the tools from main's checkout that read it.
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { MIGRATIONS } from "../policy.mjs";
import { run } from "./exec.mjs";

export function createTree({ mainDir, mergedDir, tmpDir, exec = run }) {
  const script = (name) => join(mainDir, "scripts/staging", name);
  const migration = (file) =>
    readFileSync(join(mergedDir, MIGRATIONS, file), "utf8");

  return {
    /** Runs journal.mjs over the merged tree and returns its JSON result. */
    normalize({ prs, state, base }) {
      const prsFile = join(tmpDir, "prs.json");
      const stateFile = join(tmpDir, "state.json");
      writeFileSync(prsFile, JSON.stringify(prs));
      writeFileSync(stateFile, JSON.stringify(state));
      const out = exec("node", [
        script("journal.mjs"),
        "normalize",
        "--tree",
        mergedDir,
        "--state",
        stateFile,
        "--prs",
        prsFile,
        "--base",
        base,
      ]);
      return JSON.parse(out.trim().split("\n").pop());
    },
    /** Replaces the merged tree's staging tomls with main's. */
    installTomls(apps) {
      mkdirSync(join(mergedDir, "infra/fly"), { recursive: true });
      for (const app of apps) {
        const f = `infra/fly/staging.${app}.toml`;
        copyFileSync(join(mainDir, f), join(mergedDir, f));
      }
    },
    /** Raw stdout of input-hash.mjs for one app. */
    inputHash: (app) =>
      exec(
        "node",
        [
          script("input-hash.mjs"),
          "--tree",
          mergedDir,
          "--app",
          app,
          "--main",
          mainDir,
        ],
        { cwd: mainDir },
      ),
    journalTags: () =>
      JSON.parse(migration("meta/_journal.json")).entries.map((e) => e.tag),
    migrationSql: (tag) => migration(`${tag}.sql`),
    migrationStateScript: () => readFileSync(script("migration-state.mjs")),
    dispose() {
      rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}
