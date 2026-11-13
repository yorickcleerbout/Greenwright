import { describe, expect, it } from "vitest";
import { tightenAllowlist, tightenGate, tightenLevel, tightenMaximum, tightenProtectedList } from "../src/index.js";

describe("tightenMaximum", () => {
  it("keeps the current limit when the layer asks for the same value", () => {
    expect(tightenMaximum(100, 100)).toEqual({ value: 100 });
  });

  it("accepts a lower limit", () => {
    expect(tightenMaximum(100, 40)).toEqual({ value: 40 });
  });

   it("ignores a higher limit and reports it", () => {
    expect(tightenMaximum(100, 250)).toEqual({ value: 100, ignored: 250 });
  });

  it("ignores a request that is not a number (NaN) and reports it", () => {
    expect(tightenMaximum(100, Number.NaN)).toEqual({ value: 100, ignored: Number.NaN });
  });
});

describe("tightenGate", () => {
  it("lets a layer switch a gate on", () => {
    expect(tightenGate(false, true)).toEqual({ value: true });
  });

  it("ignores a request to switch a gate off and reports it", () => {
    expect(tightenGate(true, false)).toEqual({ value: true, ignored: false });
  });

  it.each([true, false])("keeps a gate that is already %s", (state) => {
    expect(tightenGate(state, state)).toEqual({ value: state });
  });
});

describe("tightenAllowlist", () => {
  const providers = ["anthropic", "openai", "gemini"] as const;

  it("accepts a smaller list", () => {
    expect(tightenAllowlist(providers, ["anthropic"])).toEqual({ value: ["anthropic"] });
  });

  it("drops entries the current list does not allow, and reports them", () => {
    expect(tightenAllowlist(providers, ["openai", "mistral"])).toEqual({
      value: ["openai"],
      ignored: ["mistral"],
    });
  });

  it("accepts an empty list, which allows nothing", () => {
    expect(tightenAllowlist(providers, [])).toEqual({ value: [] });
  });
});

describe("tightenProtectedList", () => {
  const protectedPaths = [".github/workflows/**", "CODEOWNERS"] as const;

  it("adds new entries after the current ones", () => {
    expect(tightenProtectedList(protectedPaths, ["infra/**"])).toEqual({
      value: [".github/workflows/**", "CODEOWNERS", "infra/**"],
    });
  });

  it("keeps every current entry, even when the layer lists fewer", () => {
    expect(tightenProtectedList(protectedPaths, [])).toEqual({ value: protectedPaths });
  });

  it("does not list an entry twice", () => {
    expect(tightenProtectedList(protectedPaths, ["CODEOWNERS", "infra/**"])).toEqual({
      value: [".github/workflows/**", "CODEOWNERS", "infra/**"],
    });
  });
});

describe("tightenLevel", () => {
  const enforcement = ["off", "advisory", "strict"] as const;

  it("accepts a stricter level", () => {
    expect(tightenLevel(enforcement, "advisory", "strict")).toEqual({ value: "strict" });
  });

  it("ignores a looser level and reports it", () => {
    expect(tightenLevel(enforcement, "strict", "off")).toEqual({ value: "strict", ignored: "off" });
  });

  it("keeps the same level", () => {
    expect(tightenLevel(enforcement, "advisory", "advisory")).toEqual({ value: "advisory" });
  });

  it("refuses a level it does not know, at compile time and at run time", () => {
    // @ts-expect-error "relaxed" is not one of the enforcement levels.
    expect(tightenLevel(enforcement, "strict", "relaxed")).toEqual({
      value: "strict",
      ignored: "relaxed",
    });
  });
});