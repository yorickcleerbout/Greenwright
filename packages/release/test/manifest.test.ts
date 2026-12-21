import { describe, expect, it } from "vitest";
import { releaseManifest } from "../src/index.js";

const WORKSPACE = [
  { name: "@greenwright/cli", dependencies: { "@greenwright/config": "workspace:*", "@greenwright/core": "workspace:*" } },
  { name: "@greenwright/config", dependencies: { "@greenwright/policy": "workspace:*", zod: "4.6.7", yaml: "2.9.1" } },
  { name: "@greenwright/core", dependencies: { yaml: "2.9.1", zod: "4.6.7" } },
  { name: "@greenwright/policy" },
];

describe("releaseManifest", () => {
  it("describes one package with one command, and the workspace's third-party dependencies, pinned and sorted", () => {
    const result = releaseManifest("0.26.0", WORKSPACE);
    expect(result).toMatchObject({
      ok: true,
      manifest: {
        name: "greenwright",
        version: "0.26.0",
        license: "Apache-2.0",
        type: "module",
        bin: { greenwright: "bin/greenwright.mjs" },
        engines: { node: ">=24" },
        repository: { type: "git", url: "git+https://github.com/yorickcleerbout/Greenwright.git" },
        homepage: "https://github.com/yorickcleerbout/Greenwright#readme",
        bugs: { url: "https://github.com/yorickcleerbout/Greenwright/issues" },
        files: ["bin", "lib", "npm-shrinkwrap.json"],
        dependencies: { yaml: "2.9.1", zod: "4.6.7" },
      },
    });
    expect(result.ok && Object.keys(result.manifest.dependencies)).toEqual(["yaml", "zod"]);
  });

  it.each(["^4.6.7", "~4.6.7", ">=4", "4.x", "latest", "github:colinhacks/zod", "4.6.7 || 5"])(
    "refuses a dependency that is not pinned to one version (%s): every install must get what was tested",
    (range) => {
      const result = releaseManifest("0.26.0", [{ name: "@greenwright/github", dependencies: { zod: range } }]);
      expect(result).toEqual({ ok: false, error: `@greenwright/github depends on zod ${range}; a published dependency must be one exact version` });
    },
  );

  it("refuses two packages that need different versions of one dependency, since the published package can have only one", () => {
    const result = releaseManifest("0.26.0", [
      { name: "@greenwright/config", dependencies: { zod: "4.6.7" } },
      { name: "@greenwright/github", dependencies: { zod: "4.7.0" } },
    ]);
    expect(result).toEqual({ ok: false, error: "zod is 4.6.7 in @greenwright/config but 4.7.0 in @greenwright/github; use one version everywhere" });
  });
});
