// Running the egress proxy: one long-lived container, hardened like every
// sandbox, on the internal greenwright-egress network and on the runtime's
// ordinary network, its only way out (and its way to real DNS). Install
// sandboxes reach it by its address on greenwright-egress, which has no DNS;
// they reach the internet through it, or not at all.
import { isIP } from "node:net";
import { NETWORKS, hardeningArgs, isMountSource, isPinnedImage, type ContainerArgs } from "./container-args.js";
import { EGRESS_PROXY_PORT } from "./egress-scripts.js";
import { sharedPath } from "./host-paths.js";
import type { RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";
import { PROXY_INSTANCE, proxyName } from "./model-container.js";

/** The proxy container's name. */
export const EGRESS_PROXY_NAME = "greenwright-egress-proxy";

/** The environment that sends a sandbox's HTTP and HTTPS through the proxy at `address`. */
export function egressProxyEnv(address: string): Readonly<Record<string, string>> {
  const url = `http://${address}:${EGRESS_PROXY_PORT}`;
  return { HTTPS_PROXY: url, HTTP_PROXY: url };
}

/** What the proxy container is made of. */
export interface EgressProxyRequest {
  /** A Node.js image, pinned by digest. */
  readonly image: string;
  /** The directory written by writeEgressProxyScripts. */
  readonly scripts: string;
  readonly allowlist: readonly string[];
  /** Which watch process the proxy belongs to (proxyInstance), in its name; absent for the self-tests. */
  readonly instance?: string;
}

/** Started, with the proxy's address on greenwright-egress, or why not. */
export type EgressStartOutcome = { readonly ok: true; readonly value: { readonly address: string } } | { readonly ok: false; readonly error: string };

/** The proxy only passes bytes along: small limits are plenty. */
const PROXY_LIMITS = { cpus: 1, memoryMb: 256, pids: 64 };

/** A registry name on the allowlist: DNS characters only. */
const HOST = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;

/**
 * The arguments for `podman run` that start the proxy container, detached.
 * Refuses an image that is not pinned, a scripts path that is not safe in a
 * mount, and allowlist entries that are not plain host names. Never throws.
 */
export function egressProxyArgs(request: EgressProxyRequest): ContainerArgs {
  if (!isPinnedImage(request.image)) {
    return { ok: false, error: `"${request.image}" is not an image pinned by digest (name@sha256:...)` };
  }
  if (request.instance !== undefined && !PROXY_INSTANCE.test(request.instance)) {
    return { ok: false, error: "a proxy's instance is 1 to 16 lower-case letters and digits" };
  }
  if (!isMountSource(request.scripts)) {
    return { ok: false, error: "the proxy's scripts need an absolute path without commas, \"=\" or \".\" segments" };
  }
  const refused = request.allowlist.find((name) => !HOST.test(name));
  if (refused !== undefined || request.allowlist.length === 0) {
    return { ok: false, error: `the egress allowlist must name hosts only${refused === undefined ? "" : ` ("${refused}" is not one)`}` };
  }
  return {
    ok: true,
    value: [
      "--detach",
      "--name",
      proxyName(EGRESS_PROXY_NAME, request.instance),
      ...hardeningArgs(PROXY_LIMITS),
      "--network",
      NETWORKS["egress-proxy"],
      "--env",
      `GREENWRIGHT_EGRESS_ALLOWLIST=${request.allowlist.join(",")}`,
      "--mount",
      `type=bind,source=${request.scripts},target=/proxy,readonly`,
      request.image,
      "node",
      "/proxy/main.mjs",
    ],
  };
}

/** The runtime's ordinary (not internal) network: the proxy's way out. */
const OUTBOUND_NETWORK: Readonly<Record<Runtime["command"], string>> = { podman: "podman", docker: "bridge" };

const START_TIMEOUT_MS = 60_000;

/**
 * Starts the proxy container, replacing any earlier one: a proxy is never
 * reused, so it always runs with the image and allowlist given now. Then
 * connects it to the ordinary network as well, and returns its address on
 * greenwright-egress, where sandboxes reach it. Never throws.
 */
export async function startEgressProxy(runtime: Runtime, run: RunProcess, request: EgressProxyRequest): Promise<EgressStartOutcome> {
    // The scripts as the runtime sees them: on Windows, through Podman's machine.
  const scripts = sharedPath(runtime, request.scripts);
  if (!scripts.ok) {
    return { ok: false, error: scripts.error };
  }
  // Checked here too (egressProxyArgs refuses it as well): the name goes
  // into every command below.
  const args = egressProxyArgs({ ...request, scripts: scripts.value });
  if (!args.ok) {
    return args;
  }
  const name = proxyName(EGRESS_PROXY_NAME, request.instance);
  const step = async (what: string, commandArgs: readonly string[]): Promise<string | undefined> => {
    const result = await run(runtime.command, commandArgs, { timeoutMs: START_TIMEOUT_MS });
    if (!result.ok) {
      return result.error;
    }
    return result.value.exitCode === 0 ? undefined : `could not ${what}: ${result.value.stderr.trim().split("\n")[0] ?? ""}`;
  };

  await run(runtime.command, ["rm", "--force", name], { timeoutMs: START_TIMEOUT_MS });
  const started = await step("start the egress proxy", ["run", ...args.value]);
  if (started !== undefined) {
    return { ok: false, error: started };
  }
  const connected = await step("connect the egress proxy to the outside", ["network", "connect", OUTBOUND_NETWORK[runtime.command], name]);
  const address = connected === undefined ? await addressOn(runtime, run, NETWORKS["egress-proxy"], name) : undefined;
  if (connected !== undefined || address === undefined) {
    // A proxy without a way out, or that sandboxes cannot find, is useless and
    // must not stay around half-made.
    await run(runtime.command, ["rm", "--force", name], { timeoutMs: START_TIMEOUT_MS });
    return { ok: false, error: connected ?? `could not find the egress proxy's address on ${NETWORKS["egress-proxy"]}` };
  }
  return { ok: true, value: { address } };
}

/** The proxy `name`'s IPv4 address on `network`, or undefined when there is none. */
async function addressOn(runtime: Runtime, run: RunProcess, network: string, name: string): Promise<string | undefined> {
  const inspected = await run(runtime.command, ["inspect", "--format", `{{(index .NetworkSettings.Networks "${network}").IPAddress}}`, name], {
    timeoutMs: START_TIMEOUT_MS,
  });
  const address = inspected.ok && inspected.value.exitCode === 0 ? inspected.value.stdout.trim() : "";
  return isIP(address) === 4 ? address : undefined;
}

/** Stops and removes the proxy container of `instance` (the self-tests' when absent). */
export async function stopEgressProxy(runtime: Runtime, run: RunProcess, instance?: string): Promise<void> {
  if (instance !== undefined && !PROXY_INSTANCE.test(instance)) return;
  await run(runtime.command, ["rm", "--force", proxyName(EGRESS_PROXY_NAME, instance)], { timeoutMs: START_TIMEOUT_MS });
}