import type { Layer, Limits, MergeResult } from "./limits.js";

/**
 * Applies configuration layers on top of the host's limits, in order
 * (presets first, repo config last). Every layer can only tighten; whatever
 * it asked for that would have loosened a limit is listed in `ignored`.
 * Pure: neither the host limits nor the layers are modified.
 *
 * Stub: ignores every layer and returns the host limits unchanged.
 */
export function mergeLimits(host: Limits, _layers: readonly Layer[]): MergeResult {
  return { limits: host, ignored: [] };
}