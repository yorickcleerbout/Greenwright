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

  it.each([
    [
      "a dependency the lockfile does not have",
      { zod: "4.6.8" },
      LOCKFILE,
      "zod@4.6.8 (needed by greenwright) is not in pnpm's lockfile with an integrity hash; run pnpm install",
    ],
    [
      "a package without an integrity hash",
      { zod: "4.6.7" },
      LOCKFILE.replace("resolution: {integrity: sha512-zod==}", "resolution: {tarball: https://example.com/zod.tgz}"),
      "zod@4.6.7 (needed by greenwright) is not in pnpm's lockfile with an integrity hash; run pnpm install",
    ],
    [
      "two versions of one package, which would need a nested tree",
      { yaml: "2.9.1", helper: "1.0.0" },
      LOCKFILE.replace("  helper@1.2.3: {}", "  helper@1.2.3: {}\n\n  helper@1.0.0: {}").replace(
        "  helper@1.2.3:\n    resolution: {integrity: sha512-helper==}",
        "  helper@1.2.3:\n    resolution: {integrity: sha512-helper==}\n\n  helper@1.0.0:\n    resolution: {integrity: sha512-old==}",
      ),
      "helper is needed as 1.0.0 and as 1.2.3 (by yaml@2.9.1); the shrinkwrap holds one version of each package",
    ],
    ["a lockfile that is not YAML", { zod: "4.6.7" }, "packages: [", "pnpm's lockfile cannot be read"],
  ])("refuses %s, rather than ship a guess", (_description, dependencies, lockfile, error) => {
    expect(releaseShrinkwrap("1.2.0", dependencies, lockfile)).toEqual({ ok: false, error: expect.stringContaining(error) });
  });

  it("keeps the peers pnpm adds to a snapshot's name and versions out of npm's tree", () => {
    const withPeers = LOCKFILE.replace(
      "  yaml@2.9.1:\n    dependencies:\n      helper: 1.2.3",
      "  yaml@2.9.1(zod@4.6.7):\n    dependencies:\n      helper: 1.2.3(zod@4.6.7)",
    );
    const result = releaseShrinkwrap("1.2.0", { yaml: "2.9.1", zod: "4.6.7" }, withPeers);
    expect(result.ok && result.shrinkwrap.packages["node_modules/yaml"]?.dependencies).toEqual({ helper: "1.2.3" });
  });

  it("reads the project's part of a lockfile that also holds pnpm's own, as pnpm writes it from version 11", () => {
    const pnpmFirst = `---\nlockfileVersion: '9.0'\n\nimporters:\n  .:\n    packageManagerDependencies:\n      pnpm: 12.28.0\n\npackages:\n\n  pnpm@12.28.0:\n    resolution: {integrity: sha512-pnpm==}\n\n---\n${LOCKFILE}`;
    expect(releaseShrinkwrap("1.2.0", { yaml: "2.9.1", zod: "4.6.7" }, pnpmFirst)).toEqual(
      releaseShrinkwrap("1.2.0", { yaml: "2.9.1", zod: "4.6.7" }, LOCKFILE),
    );
    expect(releaseShrinkwrap("1.2.0", { yaml: "2.9.1", zod: "4.6.7" }, pnpmFirst)).toMatchObject({ ok: true });
  });
});
