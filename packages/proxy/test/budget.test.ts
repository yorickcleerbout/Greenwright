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
  it("prices every kind of token at its own price, and counts as tokens only the new ones: not what is read back from the cache", () => {
    // Every turn of a run resends the conversation so far; read from the
    // cache, it was counted once already, when it was written.
    expect(
      chargeFor(PRICE, { input_tokens: 1_000_000, output_tokens: 100_000, cache_creation_input_tokens: 200_000, cache_read_input_tokens: 1_000_000 }),
    ).toEqual({ tokens: 1_300_000, costUsd: 3 + 1.5 + 0.75 + 0.3 });
  });

  it("counts missing or null cache counts as zero", () => {
    expect(chargeFor(PRICE, { input_tokens: 2000, output_tokens: 1000, cache_read_input_tokens: null })).toEqual({
      tokens: 3000,
      costUsd: (2000 * 3 + 1000 * 15) / 1_000_000,
    });
  });
});

describe("chargeFor with long-context prices", () => {
  /** Prices that are five times higher for prompts over 100,000 tokens. */
  const TIERED: ModelPrice = {
    inputPerMillion: 0.1,
    outputPerMillion: 0.5,
    cacheWritePerMillion: 0.2,
    cacheReadPerMillion: 0.01,
    longContext: { aboveInputTokens: 100_000, inputPerMillion: 0.5, outputPerMillion: 2.5, cacheWritePerMillion: 1, cacheReadPerMillion: 0.05 },
  };

  it("uses the base prices for a prompt up to the threshold", () => {
    expect(chargeFor(TIERED, { input_tokens: 100_000, output_tokens: 1000 })).toEqual({ tokens: 101_000, costUsd: (100_000 * 0.1 + 1000 * 0.5) / 1_000_000 });
  });

  it("uses the long-context prices for the whole request above it", () => {
    expect(chargeFor(TIERED, { input_tokens: 100_001, output_tokens: 1000 })).toEqual({ tokens: 101_001, costUsd: (100_001 * 0.5 + 1000 * 2.5) / 1_000_000 });
  });

  it("counts cache reads and writes towards the threshold", () => {
    const usage = { input_tokens: 10_000, output_tokens: 0, cache_creation_input_tokens: 50_000, cache_read_input_tokens: 50_000 };
    expect(chargeFor(TIERED, usage).costUsd).toBe((10_000 * 0.5 + 50_000 * 1 + 50_000 * 0.05) / 1_000_000);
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
