// The container networks sandboxes use (ADR-0003). Both are created with
// --internal: containers on them can reach each other, and nothing else.
// The egress proxy and the model proxy sit on them; those are the only ways
// out. Under Podman they are also created without their own DNS: a network's
// DNS server answers only names of containers on it, and a proxy attached to
// such a network would lose its way to real DNS. Sandboxes reach the proxies
// by address instead, and have no DNS at all.
import { NETWORKS } from "./container-args.js";
import type { RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** Done, or why not. */
export type NetworkOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

const NETWORK_TIMEOUT_MS = 30_000;

/**
 * How each runtime reports, and creates, a network as it should be. Docker
 * cannot switch a network's DNS off, so only "internal" is required there.
 */
const EXPECTED: Readonly<Record<Runtime["command"], { inspect: string; wanted: string; create: readonly string[] }>> = {
  podman: { inspect: "{{.Internal}} {{.DNSEnabled}}", wanted: "true false", create: ["--internal", "--disable-dns"] },
  docker: { inspect: "{{.Internal}}", wanted: "true", create: ["--internal"] },
};

/**
 * Makes sure both networks exist as they should: internal, and under Podman
 * without their own DNS. Creates a missing one, and refuses an existing one
 * that differs (someone else's network with that name, one changed by hand,
 * or one made by an earlier Greenwright) rather than use it. Never throws.
 */
export async function ensureNetworks(runtime: Runtime, run: RunProcess): Promise<NetworkOutcome> {
  const expected = EXPECTED[runtime.command];
  for (const name of Object.values(NETWORKS)) {
    const inspected = await run(runtime.command, ["network", "inspect", "--format", expected.inspect, name], { timeoutMs: NETWORK_TIMEOUT_MS });
    if (!inspected.ok) {
      return { ok: false, error: inspected.error };
    }
    if (inspected.value.exitCode === 0) {
      if (inspected.value.stdout.trim() !== expected.wanted) {
        return {
          ok: false,
          error: `the network ${name} exists but is not internal without DNS; remove it (${runtime.command} network rm ${name}) and Greenwright creates it again`,
        };
      }
      continue;
    }

    const created = await run(runtime.command, ["network", "create", ...expected.create, name], { timeoutMs: NETWORK_TIMEOUT_MS });
    if (!created.ok) {
      return { ok: false, error: created.error };
    }
    if (created.value.exitCode !== 0) {
      return { ok: false, error: `could not create the network ${name}: ${created.value.stderr.trim().split("\n")[0] ?? ""}` };
    }
  }
  return { ok: true };
}

/** How one sandbox network stands, without changing anything. */
export type NetworkState = "ready" | "missing" | "wrong";

/**
 * How each sandbox network stands, for `greenwright doctor`: nothing is
 * created or changed.
 *
 * Stub: knows nothing.
 */
export async function checkNetworks(_runtime: Runtime, _run: RunProcess): Promise<{ readonly ok: true; readonly value: Readonly<Record<string, NetworkState>> } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not implemented yet" };
}