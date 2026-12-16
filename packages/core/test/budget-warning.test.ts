import { describe, expect, it } from "vitest";
import { BUDGET_WARNING_SHARE, budgetWarning } from "../src/index.js";

const LIMITS = { maxTokens: 3_000_000, maxCostUsd: 40 };

describe("budgetWarning", () => {
  it("warns at 80% of either limit", () => {
    expect(BUDGET_WARNING_SHARE).toBe(0.8);
  });

  it("warns once, when a run took the tokens across 80%, with both limits as they stand", () => {
    expect(budgetWarning({ tokens: 2_000_000, costUsd: 8 }, { tokens: 2_460_000, costUsd: 8.2 }, LIMITS)).toBe(
      "82% of this issue's budget is used: 2,460,000 of 3,000,000 tokens, $8.20 of $40.00. Raise limits.max_tokens_per_issue or limits.max_cost_usd_per_issue in ~/.greenwright/config.yml if it needs more.",
    );
    // Already past it before this run: said before, not again.
    expect(budgetWarning({ tokens: 2_460_000, costUsd: 8.2 }, { tokens: 2_700_000, costUsd: 9 }, LIMITS)).toBeUndefined();
  });

  it("warns when the money crosses 80%, showing the larger share", () => {
    expect(budgetWarning({ tokens: 100_000, costUsd: 30 }, { tokens: 120_000, costUsd: 36 }, LIMITS)).toBe(
      "90% of this issue's budget is used: 120,000 of 3,000,000 tokens, $36.00 of $40.00. Raise limits.max_tokens_per_issue or limits.max_cost_usd_per_issue in ~/.greenwright/config.yml if it needs more.",
    );
  });

  it("says nothing below 80%, and shows at most 100% when a run went past the limit", () => {
    expect(budgetWarning({ tokens: 0, costUsd: 0 }, { tokens: 2_399_999, costUsd: 31.99 }, LIMITS)).toBeUndefined();
    expect(budgetWarning({ tokens: 0, costUsd: 0 }, { tokens: 3_100_000, costUsd: 1 }, LIMITS)).toMatch(
      /^100% of this issue's budget is used: 3,100,000 of 3,000,000 tokens/,
    );
  });
});
