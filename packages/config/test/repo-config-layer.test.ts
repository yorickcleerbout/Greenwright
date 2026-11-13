import { describe, expect, it } from "vitest";
import { repoConfigToLayer } from "../src/index.js";

describe("repoConfigToLayer", () => {
  it("sets nothing for a config without settings", () => {
    // toStrictEqual instead of toEqual: toEqual would also accept
    // { maxTokensPerIssue: undefined, ... }, and "set to undefined" is not "absent".
    expect(repoConfigToLayer({ version: 1 })).toStrictEqual({ name: "repo config", limits: {} });
  });

    it("maps every setting to its key in Limits", () => {
    const layer = repoConfigToLayer({
      version: 1,
      budgets: { max_tokens_per_issue: 2_000_000, max_cost_usd_per_issue: 12.5, max_runtime_minutes: 60 },
      gates: { spec_approval: true },
      tdd: { enforce: "strict" },
      policy: { protected_paths: ["infra/**"] },
    });

    expect(layer).toStrictEqual({
      name: "repo config",
      limits: {
        maxTokensPerIssue: 2_000_000,
        maxCostUsdPerIssue: 12.5,
        maxRuntimeMinutes: 60,
        specApproval: true,
        tddEnforce: "strict",
        protectedPaths: ["infra/**"],
      },
    });
  });

  it("sets only what the config mentions, including settings that are false", () => {
    expect(repoConfigToLayer({ version: 1, gates: { spec_approval: false } })).toStrictEqual({
      name: "repo config",
      limits: { specApproval: false },
    });
  });
});