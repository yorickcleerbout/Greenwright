import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Treat every folder in packages/ as its own test project.
    // A single "pnpm test" at the root runs all of them,
    // and the output is grouped per package.
    projects: ["packages/*"],
  },
});