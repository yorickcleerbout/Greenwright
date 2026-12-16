import { describe, expect, it } from "vitest";
import { DEFAULT_PROTECTED_PATHS, checkManifest, type Manifest } from "../src/index.js";

/** A manifest that writes `paths`, each with a little text. */
const writing = (...paths: string[]): Manifest => ({
  message: "feat(green): SAVE10 takes 10% off",
  files: paths.map((path) => ({ path, mode: "100644" as const, content: "export const x = 1;\n" })),
});

const POLICY = { issue: 7, protectedPaths: DEFAULT_PROTECTED_PATHS };

describe("checkManifest", () => {
  it("allows ordinary changes to code and tests, and Greenwright's own folder for this issue", () => {
    expect(checkManifest(writing("src/cart.js", "test/cart.test.js", ".greenwright/runs/7/notes.md", "docs/github/workflows.md"), POLICY)).toEqual([]);
  });

  it("protects CI, Greenwright's config, code owners, submodules and git attributes by default", () => {
    expect(DEFAULT_PROTECTED_PATHS).toEqual([".github/workflows/**", ".github/actions/**", ".greenwright/**", "CODEOWNERS", ".gitmodules", ".gitattributes"]);
  });

  it("protects them even when the policy it is given lists none, so no caller can leave them out", () => {
    const bare = { issue: 7, protectedPaths: [] };
    expect(checkManifest(writing(".github/workflows/ci.yml", ".greenwright/config.yml", "CODEOWNERS"), bare)).toEqual([
      ".github/workflows/ci.yml is protected (.github/workflows/**)",
      ".greenwright/config.yml is protected (.greenwright/**)",
      "CODEOWNERS is protected (CODEOWNERS)",
    ]);
    expect(checkManifest(writing(".greenwright/runs/7/notes.md"), bare)).toEqual([]);
  });

  it.each([
    [".github/workflows/ci.yml", ".github/workflows/**"],
    [".GitHub/Workflows/ci.yml", ".github/workflows/**"],
    [".github/actions/setup/action.yml", ".github/actions/**"],
    [".greenwright/config.yml", ".greenwright/**"],
    [".greenwright/runs/8/notes.md", ".greenwright/**"],
    [".github/CODEOWNERS", "CODEOWNERS"],
    [".gitmodules", ".gitmodules"],
    ["sub/.gitattributes", ".gitattributes"],
  ])("refuses a change to the protected path %s (%s)", (path, glob) => {
    expect(checkManifest(writing(path), POLICY)).toEqual([`${path} is protected (${glob})`]);
  });

  it("protects the repository's own protected paths too, and refuses deleting a protected file as well as writing it", () => {
    const manifest: Manifest = { message: "chore: tidy", files: [{ path: "infra/prod.tf", deleted: true }] };
    expect(checkManifest(manifest, { ...POLICY, protectedPaths: [...DEFAULT_PROTECTED_PATHS, "infra/**"] })).toEqual(["infra/prod.tf is protected (infra/**)"]);
  });

  it.each(["package-lock.json", "npm-shrinkwrap.json", "pnpm-lock.yaml", "yarn.lock", "packages/web/package-lock.json"])(
    "refuses a change to the lockfile %s: only a dependency install may change one",
    (path) => {
      expect(checkManifest(writing(path), POLICY)).toEqual([`${path} is a lockfile: only a dependency install may change it`]);
    },
  );

  it("refuses binary content, and text that is not valid Unicode", () => {
    const manifest: Manifest = {
      message: "feat: images",
      files: [
        { path: "logo.png", mode: "100644", content: "\u0089PNG\u0000\u0001" },
        { path: "broken.txt", mode: "100644", content: "half a character: \ud800" },
      ],
    };
    expect(checkManifest(manifest, POLICY)).toEqual(["logo.png is a binary file", "broken.txt is not valid text"]);
  });

  it("names every problem, not only the first", () => {
    expect(checkManifest(writing(".gitmodules", "yarn.lock", "src/ok.js"), POLICY)).toEqual([
      ".gitmodules is protected (.gitmodules)",
      "yarn.lock is a lockfile: only a dependency install may change it",
    ]);
  });
});
