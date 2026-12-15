import { describe, expect, it } from "vitest";
import { versionLine } from "../src/version.js";

describe("versionLine", () => {
  it("names the version of the published package", () => {
    expect(versionLine(JSON.stringify({ name: "greenwright", version: "0.26.0", bin: { greenwright: "bin/greenwright.mjs" } }))).toBe("greenwright 0.26.0");
    expect(versionLine(JSON.stringify({ name: "greenwright", version: "1.0.0-rc.1" }))).toBe("greenwright 1.0.0-rc.1");
  });

  it.each([
    ["the workspace's package.json, which has no version", JSON.stringify({ name: "greenwright", private: true })],
    ["another package's", JSON.stringify({ name: "something-else", version: "2.0.0" })],
    ["a version that is not one", JSON.stringify({ name: "greenwright", version: "latest\nrm -rf" })],
    ["text that is not JSON", "{ not json"],
    ["no file at all", undefined],
  ])("says it runs from source for %s, rather than guess a version", (_case, manifest) => {
    expect(versionLine(manifest)).toBe("greenwright (run from source, no version)");
  });
});
