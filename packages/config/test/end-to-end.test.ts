import { mergeLimits, type Limits } from "@greenwright/policy";
import { describe, expect, it } from "vitest";
import { parseRepoConfig, repoConfigToLayer } from "../src/index.js";

/** What the host operator allows: the ceiling for every repo. */
const host: Limits = Object.freeze({
  maxTokensPerIssue: 3_000_000,
  maxCostUsdPerIssue: 40,
  maxRuntimeMinutes: 90,
  specApproval: false,
  tddEnforce: "advisory",
  allowedProviders: ["anthropic", "openai"],
  protectedPaths: [".github/workflows/**"],
});

describe("from .greenwright/config.yml to merged limits", () => {
  it("applies what tightens, and reports what would loosen", () => {
    const text = [
      "version: 1",
      "budgets:",
      "  max_cost_usd_per_issue: 60 # more than the host allows",
      "  max_runtime_minutes: 30",
      "gates:",
      "  spec_approval: true",
      "tdd:",
      "  enforce: off # looser than the host",
      "policy:",
      '  protected_paths: ["infra/**"]',
    ].join("\n");

    const parsed = parseRepoConfig(text);
    expect(parsed).toMatchObject({ ok: true });
    if (!parsed.ok) return; // tells the compiler that `parsed.value` exists below

    const { limits, ignored } = mergeLimits(host, [repoConfigToLayer(parsed.value)]);

    expect(limits).toEqual({
      ...host,
      maxRuntimeMinutes: 30,
      specApproval: true,
      protectedPaths: [".github/workflows/**", "infra/**"],
    });
    expect(ignored).toEqual([
      { layer: "repo config", key: "maxCostUsdPerIssue", ignored: 60, value: 40 },
      { layer: "repo config", key: "tddEnforce", ignored: "off", value: "advisory" },
    ]);
  });
});
