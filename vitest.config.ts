import { readdirSync } from "node:fs";
import { defineConfig } from "vitest/config";

/** Every package under packages/ is its own test project, named after it. */
const packages = readdirSync(new URL("./packages", import.meta.url), { withFileTypes: true }).filter((entry) => entry.isDirectory());

export default defineConfig({
  test: {
    // On Windows, checking or setting a file's access control list runs
    // PowerShell or icacls, which takes up to a second each; a test that reads
    // a few secrets needs more than Vitest's default of 5 seconds (ADR-0015).
    testTimeout: process.platform === "win32" ? 30_000 : 5_000,
    // extends: every project inherits the settings above.
    projects: packages.map((entry) => ({ extends: true, test: { name: `@greenwright/${entry.name}`, root: `packages/${entry.name}` } })),
  },
});