import { describe, expect, it } from "vitest";
import { releaseShrinkwrap } from "../src/index.js";

/** pnpm's lockfile, as much of it as the shrinkwrap reads: zod alone, and yaml, which needs a helper. */
const LOCKFILE = `lockfileVersion: '9.0'

importers:
  .: {}

packages:

  helper@1.2.3:
    resolution: {integrity: sha512-helper==}

  yaml@2.9.1:
    resolution: {integrity: sha512-yaml==}
    engines: {node: '>= 14.6'}
    hasBin: true

  zod@4.6.7:
    resolution: {integrity: sha512-zod==}

  vitest@4.1.12:
    resolution: {integrity: sha512-vitest==}

snapshots:

  helper@1.2.3: {}

  yaml@2.9.1:
    dependencies:
      helper: 1.2.3

  zod@4.6.7: {}

  vitest@4.1.12: {}
`;

describe("releaseShrinkwrap", () => {
  it("pins every package an install gets, and nothing else, to the version and integrity CI installed", () => {
    expect(releaseShrinkwrap("1.2.0", { yaml: "2.9.1", zod: "4.6.7" }, LOCKFILE)).toEqual({
      ok: true,
      shrinkwrap: {
        name: "greenwright",
        version: "1.2.0",
        lockfileVersion: 3,
        requires: true,
        packages: {
          "": { name: "greenwright", version: "1.2.0", dependencies: { yaml: "2.9.1", zod: "4.6.7" } },
          "node_modules/helper": {
            version: "1.2.3",
            resolved: "https://registry.npmjs.org/helper/-/helper-1.2.3.tgz",
            integrity: "sha512-helper==",
          },
          "node_modules/yaml": {
            version: "2.9.1",
            resolved: "https://registry.npmjs.org/yaml/-/yaml-2.9.1.tgz",
            integrity: "sha512-yaml==",
            dependencies: { helper: "1.2.3" },
          },
          "node_modules/zod": {
            version: "4.6.7",
            resolved: "https://registry.npmjs.org/zod/-/zod-4.6.7.tgz",
            integrity: "sha512-zod==",
          },
        },
      },
    });
  });
});
