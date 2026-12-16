import { describe, expect, it } from "vitest";
import { matchesGlob } from "../src/index.js";

describe("matchesGlob", () => {
  it.each([
    // ** spans folders, also none at all.
    [".github/workflows/ci.yml", ".github/workflows/**", true],
    [".github/workflows/deep/ci.yml", ".github/workflows/**", true],
    [".github/workflows", ".github/workflows/**", true],
    [".github/workflow.yml", ".github/workflows/**", false],
    ["docs/a/b/c.md", "docs/**/*.md", true],
    ["docs/c.md", "docs/**/*.md", true],
    // * and ? stay inside one segment.
    ["src/cart.js", "src/*.js", true],
    ["src/lib/cart.js", "src/*.js", false],
    ["src/a.js", "src/?.js", true],
    ["src/ab.js", "src/?.js", false],
    // A pattern without a slash matches that name in any folder, like .gitignore.
    ["CODEOWNERS", "CODEOWNERS", true],
    [".github/CODEOWNERS", "CODEOWNERS", true],
    ["docs/CODEOWNERS", "CODEOWNERS", true],
    ["CODEOWNERS.md", "CODEOWNERS", false],
    ["sub/yarn.lock", "*.lock", true],
    // A pattern with a slash is anchored at the root; a leading slash changes nothing.
    ["sub/.github/workflows/ci.yml", ".github/workflows/**", false],
    ["infra/prod.tf", "/infra/**", true],
    // A trailing slash means the folder and everything in it.
    ["infra/prod/main.tf", "infra/", true],
    ["infrastructure.md", "infra/", false],
    // Ignoring case: on macOS and Windows, .GitHub/Workflows is the same folder.
    [".GitHub/Workflows/ci.yml", ".github/workflows/**", true],
    // Other characters are only themselves.
    ["src/a+b.js", "src/a+b.js", true],
    ["src/aab.js", "src/a+b.js", false],
    ["src/a.js", "src/a(b).js", false],
  ])("%s against %s: %s", (path, glob, matches) => {
    expect(matchesGlob(path, glob)).toBe(matches);
  });
});
