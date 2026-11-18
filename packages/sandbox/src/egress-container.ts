// Running the egress proxy: one long-lived container, hardened like every
// sandbox, on the internal greenwright-egress network (where install
// sandboxes find it as "egress-proxy") and on the runtime's ordinary network,
// its only way out. Sandboxes reach the internet through it, or not at all.
import { NETWORKS, hardeningArgs, isMountSource, isPinnedImage, type ContainerArgs } from "./container-args.js";
import { EGRESS_PROXY_PORT } from "./egress-scripts.js";
import type { RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** The proxy container's name, and the name sandboxes use to reach it. */
export const EGRESS_PROXY_NAME = "greenwright-egress-proxy";
export const EGRESS_PROXY_ALIAS = "egress-proxy";

/** The environment that sends a sandbox's HTTP and HTTPS through the proxy. */
export const EGRESS_PROXY_ENV: Readonly<Record<string, string>> = {
  HTTPS_PROXY: `http://${EGRESS_PROXY_ALIAS}:${EGRESS_PROXY_PORT}`,
  HTTP_PROXY: `http://${EGRESS_PROXY_ALIAS}:${EGRESS_PROXY_PORT}`,
};

/** What the proxy container is made of. */
export interface EgressProxyRequest {
  /** A Node.js image, pinned by digest. */
  readonly image: string;
  /** The directory written by writeEgressProxyScripts. */
  readonly scripts: string;
  readonly allowlist: readonly string[];
}

/** Started, or why not. */
export type EgressStartOutcome = { readonly ok: true } | { readonly ok: false; readonly error: string };

/**
 * The arguments for `podman run` that start the proxy container.
 *
 * Stub: refuses.
 */
export function egressProxyArgs(_request: EgressProxyRequest): ContainerArgs {
  return { ok: false, error: "not implemented yet" };
}

/**
 * Starts the proxy container.
 *
 * Stub: starts nothing.
 */
export async function startEgressProxy(_runtime: Runtime, _run: RunProcess, _request: EgressProxyRequest): Promise<EgressStartOutcome> {
  return { ok: false, error: "not implemented yet" };
}

/**
 * Stops and removes the proxy container.
 *
 * Stub: does nothing.
 */
export async function stopEgressProxy(_runtime: Runtime, _run: RunProcess): Promise<void> {}