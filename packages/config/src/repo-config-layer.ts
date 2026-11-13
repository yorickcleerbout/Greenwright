import type { Layer } from "@greenwright/policy";
import type { RepoConfig } from "./repo-config.js";

/**
 * Turns a validated repo config into the Layer that mergeLimits applies on
 * top of the host's limits. Settings the file does not mention stay absent,
 * so they leave the current values alone.
 *
 * Stub: returns a layer that sets nothing.
 */
export function repoConfigToLayer(_config: RepoConfig): Layer {
  return { name: "repo config", limits: {} };
}