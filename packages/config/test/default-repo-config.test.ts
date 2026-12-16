import { describe, expect, it } from "vitest";
import { DEFAULT_REPO_CONFIG, parseRepoConfig } from "../src/index.js";

describe("DEFAULT_REPO_CONFIG", () => {
  it("is a valid repository config, with the strict choices", () => {
    expect(parseRepoConfig(DEFAULT_REPO_CONFIG)).toEqual({
      ok: true,
      value: {
        version: 1,
        gates: { spec_approval: true },
        tdd: { enforce: "strict" },
        policy: { protected_paths: [".greenwright/", ".github/"] },
      },
    });
  });

  it("explains itself to the maintainer who reviews it", () => {
    expect(DEFAULT_REPO_CONFIG).toMatch(/^# Greenwright settings for this repository\./);
    expect(DEFAULT_REPO_CONFIG).toContain("never looser");
  });
});
