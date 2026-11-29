import { existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";

const SRC = new URL("../src/", import.meta.url);

export async function resolve(specifier, context, nextResolve) {
  const isAlias = specifier.startsWith("@/");
  const isRelative = specifier.startsWith("./") || specifier.startsWith("../");
  if ((isAlias || isRelative) && !/\.[cm]?[jt]sx?$/.test(specifier)) {
    const base = isAlias
      ? new URL(specifier.slice(2), SRC)
      : new URL(specifier, context.parentURL);
    const file = fileURLToPath(base) + ".ts";
    if (existsSync(file)) return nextResolve(pathToFileURL(file).href, context);
  }
  return nextResolve(specifier, context);
}
