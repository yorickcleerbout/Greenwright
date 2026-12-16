// The security-relevant settings that configuration layers may only tighten.

/** tdd.enforce levels, from loosest to strictest. */
export const TDD_ENFORCEMENT = ["off", "advisory", "strict"] as const;

/** "off" | "advisory" | "strict", derived from the list so the two cannot drift apart. */
export type TddEnforcement = (typeof TDD_ENFORCEMENT)[number];

/** Every security-relevant setting, as it applies after merging. */
export interface Limits {
  readonly maxTokensPerIssue: number;
  readonly maxCostUsdPerIssue: number;
  readonly maxRuntimeMinutes: number;
  readonly specApproval: boolean;
  readonly tddEnforce: TddEnforcement;
  readonly allowedProviders: readonly string[];
  readonly protectedPaths: readonly string[];
}

/** One configuration layer (a preset, or the repo config) and the limits it sets. */
export interface Layer {
  /** Shown to maintainers, e.g. "preset github:my-org/presets/node.yml" or "repo config". */
  readonly name: string;
  /** Only the keys this layer sets; a missing key leaves the current value alone. */
  readonly limits: Partial<Limits>;
}

/** A request a layer made that was not (fully) applied, because it would have loosened a limit. */
export interface IgnoredRequest {
  /** The layer that made the request. */
  readonly layer: string;
  /** Which limit it was about. */
  readonly key: keyof Limits;
  /** The part of the request that was refused. */
  readonly ignored: Limits[keyof Limits];
  /** The value that applies after this layer. */
  readonly value: Limits[keyof Limits];
}

/** The merged limits and everything that was refused on the way. */
export interface MergeResult {
  readonly limits: Limits;
  readonly ignored: readonly IgnoredRequest[];
}
