import { describe, expect, it } from "vitest";
import { modelPricesFrom, parseHostConfig, renderHostConfig } from "../src/index.js";

const BASE = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });

/** The first host config with a models section added at the end. */
const withModels = (models: string) => `${BASE}\nmodels:\n${models}`;

const HAIKU = `  claude-haiku-5-5:
    provider: anthropic
    prices:
      input: 0.10
      output: 0.50
      cache_write: 0.20
      cache_read: 0.01
    long_context:
      above_input_tokens: 100000
      input: 0.50
      output: 2.50
      cache_write: 1
      cache_read: 0.05
`;

describe("the models section of the host config", () => {
  it("is optional, so a config written before it existed stays valid", () => {
    expect(parseHostConfig(BASE)).toMatchObject({ ok: true });
  });

  it("gives the model proxy each model's prices, with its long-context prices", () => {
    const parsed = parseHostConfig(withModels(HAIKU));
    expect(parsed.ok && modelPricesFrom(parsed.value)).toEqual({
      "claude-haiku-5-5": {
        inputPerMillion: 0.1,
        outputPerMillion: 0.5,
        cacheWritePerMillion: 0.2,
        cacheReadPerMillion: 0.01,
        longContext: { aboveInputTokens: 100_000, inputPerMillion: 0.5, outputPerMillion: 2.5, cacheWritePerMillion: 1, cacheReadPerMillion: 0.05 },
      },
    });
  });

  it("gives a model without long-context prices just its prices", () => {
    const parsed = parseHostConfig(
      withModels("  claude-test:\n    provider: anthropic\n    prices: { input: 3, output: 15, cache_write: 6, cache_read: 0.3 }\n"),
    );
    expect(parsed.ok && modelPricesFrom(parsed.value)).toEqual({
      "claude-test": { inputPerMillion: 3, outputPerMillion: 15, cacheWritePerMillion: 6, cacheReadPerMillion: 0.3 },
    });
  });

  it.each([
    ["a long-context price lower than the normal one", HAIKU.replace("output: 2.50", "output: 0.25"), "long_context"],
    ["a price that is not positive", HAIKU.replace("input: 0.10", "input: 0"), "prices"],
    ["a missing price", HAIKU.replace("      cache_read: 0.01\n", ""), "prices"],
    ["an unknown field", HAIKU.replace("provider: anthropic", "provider: anthropic\n    discount: 0.5"), "discount"],
    ["an unknown provider", HAIKU.replace("provider: anthropic", "provider: someone"), "provider"],
    ["a model name with a space", HAIKU.replace("claude-haiku-5-5:", '"claude haiku":'), "models"],
  ])("refuses %s", (_description, models, where) => {
    const parsed = parseHostConfig(withModels(models));
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? [] : parsed.errors.map((error) => `${error.path} ${error.message}`).join("\n")).toContain(where);
  });
});
