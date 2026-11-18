// The container networks sandboxes use (ADR-0003). Both are created with
// --internal: containers on them can reach each other, and nothing else.
// Part 3 and 4 put the egress proxy and the model proxy on them; those are
// then the only ways out.
import { NETWORKS } from "./container-args.js";
import type { RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** Done, or why not. */
export type NetworkOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * Makes sure both networks exist and are internal.
 *
 * Stub: does nothing.
 */
export async function ensureNetworks(_runtime: Runtime, _run: RunProcess): Promise<NetworkOutcome> {
  return { ok: false, error: "not implemented yet" };
}