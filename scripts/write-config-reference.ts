// Writes docs/config-reference.md from the config schemas and their notes
// (`pnpm docs:config`). A test fails while the file differs from what this
// writes, so the reference cannot drift from what the parser accepts.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
// The root has no workspace dependencies, so the package is imported by path.
import { configReference } from "../packages/config/src/index.js";

const path = fileURLToPath(new URL("../docs/config-reference.md", import.meta.url));
await writeFile(path, configReference(), "utf8");
console.log(`Wrote ${path}`);
