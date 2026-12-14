import { describe, expect, it } from "vitest";
import { rewriteWorkspaceImports } from "../src/index.js";

const TARGETS = {
  "@greenwright/config": "lib/config/src/index.js",
  "@greenwright/platform": "lib/platform/src/index.js",
  "@greenwright/platform/testing": "lib/platform/src/testing.js",
};

describe("rewriteWorkspaceImports", () => {
  it("points static imports, re-exports and dynamic imports of workspace packages at their files, and leaves everything else alone", () => {
    const untouched = ['import { z } from "zod";', 'import { join } from "node:path";', 'import { a } from "./a.js";', 'const name = "@greenwright/config";'];
    const code = [
      ...untouched,
      'import { parseRepoConfig } from "@greenwright/config";',
      'export { isPrivate } from "@greenwright/platform";',
      'import "@greenwright/platform/testing";',
      'const lazy = await import("@greenwright/config");',
    ].join("\n");
    expect(rewriteWorkspaceImports(code, "lib/cli/src/watch.js", TARGETS)).toEqual({
      ok: true,
      code: [
        ...untouched,
        'import { parseRepoConfig } from "../../config/src/index.js";',
        'export { isPrivate } from "../../platform/src/index.js";',
        'import "../../platform/src/testing.js";',
        'const lazy = await import("../../config/src/index.js");',
      ].join("\n"),
    });
  });

  it("starts a path in the same folder with ./, which an import needs to be read as a path", () => {
    expect(rewriteWorkspaceImports('import { x } from "@greenwright/platform/testing";', "lib/platform/src/acl.js", TARGETS)).toEqual({
      ok: true,
      code: 'import { x } from "./testing.js";',
    });
  });

  it("refuses an import of a workspace package it has no file for, rather than ship one that cannot load", () => {
    const result = rewriteWorkspaceImports('import { y } from "@greenwright/tools";', "lib/cli/src/cli.js", TARGETS);
    expect(result).toEqual({ ok: false, error: 'lib/cli/src/cli.js imports "@greenwright/tools", which the published package does not have' });
  });
});
