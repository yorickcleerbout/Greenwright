// Running the model proxy: one long-lived container, hardened like every
// sandbox. It starts on the runtime's ordinary network (its way out, to the
// provider, and to real DNS), with its admin port published only to this
// machine's loopback interface, and is then connected to the internal
// greenwright-model network, where sandboxes reach it by address. The API key
// and the admin secret go into the proxy's environment and nowhere else.
import { isIP } from "node:net";
import { MODEL_ADMIN_PORT, MODEL_PROXY_PORT, type ModelPrice } from "@greenwright/proxy";
import { NETWORKS, hardeningArgs, isMountSource, isPinnedImage, type ContainerArgs } from "./container-args.js";
import type { RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** The proxy container's name. */
export const MODEL_PROXY_NAME = "greenwright-model-proxy";

/** What the proxy container is made of. */
export interface ModelProxyRequest {
  /** A Node.js image, pinned by digest. */
  readonly image: string;
  /** The directory written by writeModelProxyScripts. */
  readonly scripts: string;
  readonly anthropicKey: string;
  /** At least 32 characters of letters, digits, "-" and "_". */
  readonly adminSecret: string;
  readonly prices: Readonly<Record<string, ModelPrice>>;
}

/** Where sandboxes reach the proxy, and where the host reaches its admin server. */
export interface ModelProxyEndpoints {
  /** The proxy's address on greenwright-model. */
  readonly address: string;
  /** The admin server, on this machine's loopback interface: http://127.0.0.1:<port>. */
  readonly adminUrl: string;
}

/** Started, or why not. */
export type ModelStartOutcome = { readonly ok: true; readonly value: ModelProxyEndpoints } | { readonly ok: false; readonly error: string };

/** The base URL a sandbox's model client uses to reach the proxy at `address`. */
export function modelProxyUrl(address: string): string {
  return `http://${address}:${MODEL_PROXY_PORT}`;
}

/**
 * The arguments for `podman run` that start the proxy container.
 *
 * Stub: refuses.
 */
export function modelProxyArgs(_runtime: Runtime, _request: ModelProxyRequest): ContainerArgs {
  return { ok: false, error: "not implemented yet" };
}

/**
 * Starts the proxy container.
 *
 * Stub: starts nothing.
 */
export async function startModelProxy(_runtime: Runtime, _run: RunProcess, _request: ModelProxyRequest): Promise<ModelStartOutcome> {
  return { ok: false, error: "not implemented yet" };
}

/**
 * Stops and removes the proxy container.
 *
 * Stub: does nothing.
 */
export async function stopModelProxy(_runtime: Runtime, _run: RunProcess): Promise<void> {}