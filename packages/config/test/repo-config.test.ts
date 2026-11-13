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

  describe("reports each problem with the path of the offending key", () => {
    it.each([
      ["a budget that is not a number", "budgets:\n  max_cost_usd_per_issue: forty", "budgets.max_cost_usd_per_issue"],
      ["an infinite budget", "budgets:\n  max_cost_usd_per_issue: .inf", "budgets.max_cost_usd_per_issue"],
      ["a NaN budget", "budgets:\n  max_cost_usd_per_issue: .nan", "budgets.max_cost_usd_per_issue"],
      ["a negative budget", "budgets:\n  max_runtime_minutes: -5", "budgets.max_runtime_minutes"],
      ["a fractional token budget", "budgets:\n  max_tokens_per_issue: 1.5", "budgets.max_tokens_per_issue"],
      ["an unknown enforcement level", "tdd:\n  enforce: relaxed", "tdd.enforce"],
      ["a gate written as yes", "gates:\n  spec_approval: yes", "gates.spec_approval"],
      ["an empty protected path", 'policy:\n  protected_paths: [""]', "policy.protected_paths.0"],
    ])("%s", (_description, settings, path) => {
      expect(parseRepoConfig(`version: 1\n${settings}`)).toMatchObject({ ok: false, errors: [{ path }] });
    });

    it("names a misspelled key, so a typo cannot silently drop a setting", () => {
      expect(parseRepoConfig("version: 1\ngates:\n  spec_aproval: true")).toEqual({
        ok: false,
        errors: [{ path: "gates", message: expect.stringContaining("spec_aproval") }],
      });
    });

    it("rejects any version other than 1", () => {
      expect(parseRepoConfig("version: 2")).toMatchObject({ ok: false, errors: [{ path: "version" }] });
    });
  });

  describe("never acts on a file the YAML parser had to guess about", () => {
    it.each([
      ["an unclosed brace", "version: 1\nbudgets: {max_tokens_per_issue: 3"],
      ["a key written twice", "version: 1\ngates:\n  spec_approval: true\ngates:\n  spec_approval: false"],
      ["a tab used for indentation", "version: 1\ngates:\n\tspec_approval: true"],
    ])("%s", (_description, text) => {
      expect(parseRepoConfig(text)).toMatchObject({
        ok: false,
        errors: [{ path: "", message: expect.stringMatching(/at line \d+, column \d+$/) }],
      });
    });
  });
});