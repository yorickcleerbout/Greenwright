import type { Layer, Limits } from "@greenwright/policy";
import type { RepoConfig } from "./repo-config.js";

/**
 * Turns a validated repo config into the Layer that mergeLimits applies on
 * top of the host's limits. Settings the file does not mention stay absent,
 * so they leave the current values alone.
 */
export function repoConfigToLayer(config: RepoConfig): Layer {
  // Missing sections become empty objects, so every setting below can be read directly.
  const { budgets = {}, gates = {}, tdd = {}, policy = {} } = config;

  return {
    name: "repo config",
    limits: {
      ...setting("maxTokensPerIssue", budgets.max_tokens_per_issue),
      ...setting("maxCostUsdPerIssue", budgets.max_cost_usd_per_issue),
      ...setting("maxRuntimeMinutes", budgets.max_runtime_minutes),
      ...setting("specApproval", gates.spec_approval),
      ...setting("tddEnforce", tdd.enforce),
      ...setting("protectedPaths", policy.protected_paths),
    },
  };
}

/**
 * `{ [key]: value }` when the setting is present, `{}` when it is not.
 * Spreading the result adds the key only when there is something to add.
 */
function setting<K extends keyof Limits>(key: K, value: Limits[K] | undefined): Partial<Limits> {
  return value === undefined ? {} : { [key]: value };
}
