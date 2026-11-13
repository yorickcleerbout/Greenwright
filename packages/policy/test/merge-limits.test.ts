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

    it("reports every refused request with its layer, and keeps the stricter value", () => {
        const result = mergeLimits(host, [
        { name: "preset node", limits: { maxCostUsdPerIssue: 25 } },
        {
            name: "repo config",
            limits: { maxCostUsdPerIssue: 30, tddEnforce: "off", allowedProviders: ["anthropic", "mistral"] },
        },
        ]);

        expect(result.limits).toMatchObject({
        maxCostUsdPerIssue: 25,
        tddEnforce: "advisory",
        allowedProviders: ["anthropic"],
        });
        expect(result.ignored).toEqual([
        { layer: "repo config", key: "maxCostUsdPerIssue", ignored: 30, value: 25 },
        { layer: "repo config", key: "tddEnforce", ignored: "off", value: "advisory" },
        { layer: "repo config", key: "allowedProviders", ignored: ["mistral"], value: ["anthropic"] },
        ]);
  });
});