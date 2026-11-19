import { describe, expect, it } from "vitest";
import { NO_USAGE, admit, chargeFor, type Grant, type ModelPrice } from "../src/index.js";

const PRICE: ModelPrice = { inputPerMillion: 3, outputPerMillion: 15, cacheWritePerMillion: 3.75, cacheReadPerMillion: 0.3 };
const PRICES = { "claude-sonnet-test": PRICE };
const GRANT: Grant = {
  runId: "run-7f3a9c",
  agent: "builder",
  models: ["claude-sonnet-test"],
  budget: { maxTokens: 100_000, maxCostUsd: 5 },
  expiresAtMs: Number.MAX_SAFE_INTEGER,
};

describe("chargeFor", () => {
  it("counts every kind of token at its own price", () => {
    expect(
      chargeFor(PRICE, { input_tokens: 1_000_000, output_tokens: 100_000, cache_creation_input_tokens: 200_000, cache_read_input_tokens: 1_000_000 }),
    ).toEqual({ tokens: 2_300_000, costUsd: 3 + 1.5 + 0.75 + 0.3 });
  });

  it("counts missing or null cache counts as zero", () => {
    expect(chargeFor(PRICE, { input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: null })).toEqual({
      tokens: 3000,
      costUsd: (2000 * 3 + 1000 * 15) / 1_000_000,
    });
  });
});

describe("admit", () => {
  it("lets a request through that fits", () => {
    expect(admit(GRANT, NO_USAGE, { model: "claude-sonnet-test", maxTokens: 4096 }, PRICES)).toEqual({ ok: true });
  });

  it.each([
    ["a model the run may not use", NO_USAGE, { model: "claude-opus-test", maxTokens: 4096 }, PRICES, 403],
    ["a model without a known price", NO_USAGE, { model: "claude-sonnet-test", maxTokens: 4096 }, {}, 403],
    ["a run whose money is spent", { tokens: 10, costUsd: 5 }, { model: "claude-sonnet-test", maxTokens: 1 }, PRICES, 429],
    ["an answer that could exceed the tokens left", { tokens: 98_000, costUsd: 1 }, { model: "claude-sonnet-test", maxTokens: 4096 }, PRICES, 429],
    ["NaN as max_tokens", NO_USAGE, { model: "claude-sonnet-test", maxTokens: Number.NaN }, PRICES, 429],
  ])("refuses %s", (_description, used, request, prices, status) => {
    expect(admit(GRANT, used, request, prices)).toMatchObject({ ok: false, status });
  });

  it("knows no price for a model named like an object's built-in property", () => {
    expect(admit({ ...GRANT, models: ["constructor"] }, NO_USAGE, { model: "constructor", maxTokens: 1 }, PRICES)).toMatchObject({
      ok: false,
      status: 403,
    });
  });
});