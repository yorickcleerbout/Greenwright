import { readdirSync } from "node:fs";
import { defineConfig } from "vitest/config";

/** Every package under packages/ is its own test project, named after it. */
const packages = readdirSync(new URL("./packages", import.meta.url), { withFileTypes: true }).filter((entry) => entry.isDirectory());

export default defineConfig({
  test: {
    // On Windows, checking or setting a file's access control list runs
    // PowerShell or icacls, which takes up to a second each; a test, or a
    // test's setup (beforeEach), that writes a few private files needs more
    // than Vitest's defaults of 5 and 10 seconds (ADR-0015).
    testTimeout: process.platform === "win32" ? 30_000 : 5_000,
    hookTimeout: process.platform === "win32" ? 30_000 : 10_000,
    // `pnpm test:coverage` (CI, on Linux with Node 24): how much of the
    // production code the tests run, with a floor CI enforces. Every change
    // is built test first, so the numbers stay high by themselves; the floor
    // catches a change that slipped in untested. 90% of statements and 80% of
    // branches are the OpenSSF Best Practices badge's gold-level minimums.
    coverage: {
      provider: "v8",
      include: ["packages/*/src/**"],
      // What only tests use: fakes and helpers for other packages' tests.
      exclude: ["packages/*/src/testing.ts"],
      reporter: ["text-summary", "html"],
      thresholds: { statements: 90, branches: 80 },
    },
    // extends: every project inherits the settings above.
    projects: packages.map((entry) => ({ extends: true, test: { name: `@greenwright/${entry.name}`, root: `packages/${entry.name}` } })),
  },
});
