import { TDD_ENFORCEMENT } from "./limits.js";
import type { IgnoredRequest, Layer, Limits, MergeResult } from "./limits.js";
import { tightenAllowlist, tightenGate, tightenLevel, tightenMaximum, tightenProtectedList } from "./tighten.js";
import type { Tightened } from "./types.js";

/** How one setting is tightened: the current value and a request in, the result out. */
type Rule<T> = (current: T, requested: T) => Tightened<T>;

/**
 * The tighten rule for every key of Limits. The mapped type makes this table
 * exhaustive: adding a key to Limits without choosing its rule is a compile error.
 */
const RULES: { readonly [K in keyof Limits]: Rule<Limits[K]> } = {
  maxTokensPerIssue: tightenMaximum,
  maxCostUsdPerIssue: tightenMaximum,
  maxRuntimeMinutes: tightenMaximum,
  specApproval: tightenGate,
  tddEnforce: (current, requested) => tightenLevel(TDD_ENFORCEMENT, current, requested),
  allowedProviders: tightenAllowlist,
  protectedPaths: tightenProtectedList,
};

/** The keys of Limits, in a fixed order, taken from the rule table. */
const KEYS = Object.keys(RULES) as (keyof Limits)[];

/**
 * Applies configuration layers on top of the host's limits, in order
 * (presets first, repo config last). Every layer can only tighten; whatever
 * it asked for that would have loosened a limit is listed in `ignored`.
 * Pure: neither the host limits nor the layers are modified.
 */
export function mergeLimits(host: Limits, layers: readonly Layer[]): MergeResult {
  let limits = host;
  const ignored: IgnoredRequest[] = [];

  for (const layer of layers) {
    for (const key of KEYS) {
      const step = applyLayerToKey(limits, layer, key);
      limits = step.limits;
      if (step.ignored !== undefined) {
        ignored.push(step.ignored);
      }
    }
  }

  return { limits, ignored };
}

/** Applies one layer's request for one key, if the layer sets that key. */
function applyLayerToKey<K extends keyof Limits>(
  limits: Limits,
  layer: Layer,
  key: K,
): { limits: Limits; ignored?: IgnoredRequest } {
  const requested = layer.limits[key];
  if (requested === undefined) {
    return { limits };
  }

  const rule: Rule<Limits[K]> = RULES[key];
  const result = rule(limits[key], requested);
  const next: Limits = { ...limits, [key]: result.value };

  if (result.ignored === undefined) {
    return { limits: next };
  }
  return {
    limits: next,
    ignored: { layer: layer.name, key, ignored: result.ignored, value: result.value },
  };
}