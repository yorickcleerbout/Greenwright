// A warning when an issue's runs have used most of its budget, so a person
// can raise the limit before a run is refused for it, instead of after.
import type { IssueLimits } from "./runs.js";
import type { Usage } from "./store.js";

/** The share of either limit at which watch warns, once. */
export const BUDGET_WARNING_SHARE = 0.8;

/**
 * The warning to show when a run took the issue's usage from `before` to
 * `after` across the warning share of its tokens or its money, or undefined.
 * Only the run that crosses the line warns: later runs stay quiet, and the
 * status comment shows the usage against the limits all the time.
 */
export function budgetWarning(before: Usage, after: Usage, limits: IssueLimits): string | undefined {
  const share = (usage: Usage) => Math.max(usage.tokens / limits.maxTokens, usage.costUsd / limits.maxCostUsd);
  if (!(share(before) < BUDGET_WARNING_SHARE && share(after) >= BUDGET_WARNING_SHARE)) return undefined;
  const percent = Math.min(100, Math.floor(share(after) * 100));
  return (
    `${percent}% of this issue's budget is used: ` +
    `${after.tokens.toLocaleString("en-US")} of ${limits.maxTokens.toLocaleString("en-US")} tokens, ` +
    `$${after.costUsd.toFixed(2)} of $${limits.maxCostUsd.toFixed(2)}. ` +
    "Raise limits.max_tokens_per_issue or limits.max_cost_usd_per_issue in ~/.greenwright/config.yml if it needs more."
  );
}
