import { describe, expect, it } from "vitest";
import { releaseVersion } from "../src/index.js";

describe("releaseVersion", () => {
  it("reads the version from a release tag", () => {
    expect(releaseVersion("v0.26.0")).toEqual({ ok: true, version: "0.26.0", prerelease: false });
    expect(releaseVersion("v1.10.3")).toEqual({ ok: true, version: "1.10.3", prerelease: false });
  });

  it("marks a version with a prerelease part, so it is not published as the latest", () => {
    expect(releaseVersion("v1.0.0-rc.1")).toEqual({ ok: true, version: "1.0.0-rc.1", prerelease: true });
  });

  it.each(["0.26.0", "v0.26", "v01.2.3", "v1.2.3+build.5", "v1.2.3-", "v1.2.3-rc..1", "v1.2.3\n", "refs/tags/v1.2.3", ""])(
    "refuses %j, saying what a release tag looks like",
    (tag) => {
      const result = releaseVersion(tag);
      expect(result.ok).toBe(false);
      expect(result.ok ? "" : result.error).toContain("v<major>.<minor>.<patch>");
    },
  );
});
