// The container networks sandboxes use (ADR-0003). Both are created with
// --internal: containers on them can reach each other, and nothing else.
// Part 3 and 4 put the egress proxy and the model proxy on them; those are
// then the only ways out.
import { NETWORKS } from "./container-args.js";
import type { RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** Done, or why not. */
export type NetworkOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

const NETWORK_TIMEOUT_MS = 30_000;

/**
 * Makes sure both networks exist and are internal: creates a missing one,
 * and refuses an existing one that is not internal (someone else's network
 * with that name, or one changed by hand) rather than use it. Never throws.
 */
export async function ensureNetworks(runtime: Runtime, run: RunProcess): Promise<NetworkOutcome> {
  for (const name of Object.values(NETWORKS)) {
    const inspected = await run(runtime.command, ["network", "inspect", "--format", "{{.Internal}}", name], { timeoutMs: NETWORK_TIMEOUT_MS });
    if (!inspected.ok) {
      return { ok: false, error: inspected.error };
    }
    if (inspected.value.exitCode === 0) {
      if (inspected.value.stdout.trim() !== "true") {
        return {
          ok: false,
          error: `the network ${name} exists but is not internal; remove it (${runtime.command} network rm ${name}) and Greenwright creates it again`,
        };
      }
      continue;
    }

    const created = await run(runtime.command, ["network", "create", "--internal", name], { timeoutMs: NETWORK_TIMEOUT_MS });
    if (!created.ok) {
      return { ok: false, error: created.error };
    }
    if (created.value.exitCode !== 0) {
      return { ok: false, error: `could not create the network ${name}: ${created.value.stderr.trim().split("\n")[0] ?? ""}` };
    }
  }
  return { ok: true };
}