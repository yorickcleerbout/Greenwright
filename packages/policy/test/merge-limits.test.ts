import { describe, expect, it } from "vitest";
import { mergeLimits, type Limits } from "../src/index.js";

/** The host's limits: the ceiling every layer starts from. Frozen, so any attempt to modify it throws. */
const host: Limits = Object.freeze({
  maxTokensPerIssue: 3_000_000,
  maxCostUsdPerIssue: 40,
  maxRuntimeMinutes: 90,
  specApproval: false,
  tddEnforce: "advisory",
  allowedProviders: ["anthropic", "openai", "gemini"],
  protectedPaths: [".github/workflows/**"],
});

describe("mergeLimits", () => {
  it("returns the host limits when there are no layers", () => {
    expect(mergeLimits(host, [])).toEqual({ limits: host, ignored: [] });
  });

    it("applies every layer in order, each one tightening what it sets", () => {
    const result = mergeLimits(host, [
      { name: "preset node", limits: { maxCostUsdPerIssue: 25, tddEnforce: "strict" } },
      {
        name: "repo config",
        limits: {
          maxCostUsdPerIssue: 10,
          specApproval: true,
          allowedProviders: ["anthropic"],
          protectedPaths: ["infra/**"],
        },
      },
    ]);

    expect(result).toEqual({
      limits: {
        ...host,
        maxCostUsdPerIssue: 10,
        specApproval: true,
        tddEnforce: "strict",
        allowedProviders: ["anthropic"],
        protectedPaths: [".github/workflows/**", "infra/**"],
      },
      ignored: [],
    });
  });
});