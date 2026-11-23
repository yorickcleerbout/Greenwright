// Both proxies for watch (Section 8.4): the egress proxy, through which
// install sandboxes reach package registries, and the model proxy, through
// which agents reach their models with a run token instead of the API key.
// Started once when watch starts, stopped when it ends.
import type { AdminClient, ModelPrice } from "@greenwright/proxy";
import type { RunProcess, Runtime } from "@greenwright/sandbox";

/** What starting the proxies needs from the outside world. */
export interface ProxiesDeps {
  readonly run: RunProcess;
  readonly fetch: typeof fetch;
  /** Waits between attempts to reach the admin server; tests pass one that does not wait. */
  readonly wait?: (ms: number) => Promise<void>;
}

/** The proxies' image, the key the model proxy holds, and the prices it charges by. */
export interface ProxiesRequest {
  readonly image: string;
  readonly anthropicKey: string;
  readonly prices: Readonly<Record<string, ModelPrice>>;
}

/** Both proxies, running. */
export interface RunningProxies {
  readonly runtime: Runtime;
  /** The model proxy's admin server, for grants, usage and revoking. */
  readonly admin: AdminClient;
  /** Where sandboxes reach the model proxy. */
  readonly modelUrl: string;
  /** The environment that sends a sandbox's HTTPS through the egress proxy. */
  readonly egressEnv: Readonly<Record<string, string>>;
  /** Removes both proxies and their scripts. Safe to call more than once; never throws. */
  stop(): Promise<void>;
}

/** Both proxies, running, or why they could not start. */
export type ProxiesOutcome = { readonly ok: true; readonly value: RunningProxies } | { readonly ok: false; readonly error: string };

/**
 * Starts both proxies.
 *
 * Stub: starts nothing.
 */
export async function startProxies(_deps: ProxiesDeps, _request: ProxiesRequest): Promise<ProxiesOutcome> {
  return { ok: false, error: "not implemented yet" };
}