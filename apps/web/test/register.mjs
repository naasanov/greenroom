import { register } from "node:module";

// Lets `node --test` load web sources that use the `@/` alias and extensionless imports.
register("./resolve-hooks.mjs", import.meta.url);
