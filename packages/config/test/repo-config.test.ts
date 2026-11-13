import { describe, expect, it } from "vitest";
import { parseRepoConfig } from "../src/index.js";

describe("parseRepoConfig", () => {
  it("rejects an empty file", () => {
    expect(parseRepoConfig("")).toMatchObject({ ok: false });
  });

  it("accepts the smallest valid config", () => {
    expect(parseRepoConfig("version: 1\n")).toEqual({ ok: true, value: { version: 1 } });
  });

  it("accepts every security setting", () => {
    const text = [
      "version: 1",
      "budgets:",
      "  max_tokens_per_issue: 2000000",
      "  max_cost_usd_per_issue: 12.5",
      "  max_runtime_minutes: 60",
      "gates:",
      "  spec_approval: true",
      "tdd:",
      "  enforce: strict",
      "policy:",
      '  protected_paths: ["infra/**", "migrations/**"]',
    ].join("\n");

    expect(parseRepoConfig(text)).toEqual({
      ok: true,
      value: {
        version: 1,
        budgets: { max_tokens_per_issue: 2_000_000, max_cost_usd_per_issue: 12.5, max_runtime_minutes: 60 },
        gates: { spec_approval: true },
        tdd: { enforce: "strict" },
        policy: { protected_paths: ["infra/**", "migrations/**"] },
      },
    });
  });
});