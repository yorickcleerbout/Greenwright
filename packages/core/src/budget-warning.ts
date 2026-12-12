// A warning when an issue's runs have used most of its budget.
import type { IssueLimits } from "./runs.js";
import type { Usage } from "./store.js";

/** The share of either limit at which watch warns, once. */
export const BUDGET_WARNING_SHARE = 0;

/**
 * The warning to show when a run took the issue's usage from `before` to
 * `after` across the warning share of its tokens or its money, or undefined.
 */
export function budgetWarning(before: Usage, after: Usage, limits: IssueLimits): string | undefined {
  return undefined;
}
