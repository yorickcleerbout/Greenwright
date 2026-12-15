// Running the model proxy: one long-lived container, hardened like every
// sandbox. It starts on the runtime's ordinary network (its way out, to the
// provider, and to real DNS), with its admin port published only to this
// machine's loopback interface, and is then connected to the internal
// greenwright-model network, where sandboxes reach it by address.
//
// The API key and the admin secret reach the proxy's environment without ever
// being an argument of the runtime's command line, where ps (for every user of
// the machine, while the command runs) and podman inspect would show them.
// With Podman they are secrets, created from the runtime's standard input and
// handed to the proxy as environment variables. Docker has secrets only in
// swarm mode, so there they come from an env file that only this user can
// read, and that exists only while the proxy starts.
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MODEL_ADMIN_PORT, MODEL_PROXY_PORT, type ModelPrice } from "@greenwright/proxy";
import { NETWORKS, hardeningArgs, isMountSource, isPinnedImage, type ContainerArgs } from "./container-args.js";
import type { RunProcess } from "./process.js";
import { sharedPath } from "./host-paths.js";
import type { Runtime } from "./runtime.js";

/** The proxy container's name. */
export const MODEL_PROXY_NAME = "greenwright-model-proxy";

/**
 * A watch process's own suffix for its proxies' names (proxyInstance):
 * lower-case letters and digits only, so a name can never reach another
 * container. Shared with the egress proxy.
 */
export const PROXY_INSTANCE = /^[a-z0-9]{1,16}$/;

/** `base`, or `base-<instance>` for the proxies of one watch process. */
export function proxyName(base: string, instance: string | undefined): string {
  return instance === undefined ? base : `${base}-${instance}`;
}

/** The Podman secrets the proxy reads its key and admin secret from, and the variables they become. */
const SECRETS = [
  { name: "greenwright-anthropic-key", variable: "GREENWRIGHT_ANTHROPIC_KEY", value: (request: ModelProxyRequest) => request.anthropicKey },
  { name: "greenwright-admin-secret", variable: "GREENWRIGHT_ADMIN_SECRET", value: (request: ModelProxyRequest) => request.adminSecret },
] as const;

/** What the proxy container is made of. */
export interface ModelProxyRequest {
  /**
   * Which watch process the proxy belongs to (proxyInstance): its container
   * and secrets carry it in their names, so two processes never replace each
   * other's proxy. Absent for the self-tests, which use the plain names.
   */
  readonly instance?: string;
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

/** The proxy passes requests along and counts: small limits are plenty. */
const PROXY_LIMITS = { cpus: 1, memoryMb: 256, pids: 64 };

/** The runtime's ordinary (not internal) network: the proxy's way out. */
const OUTBOUND_NETWORK: Readonly<Record<Runtime["command"], string>> = { podman: "podman", docker: "bridge" };

const SECRET = /^[A-Za-z0-9_-]{32,128}$/;
/** An API key: printable characters only, so it can never break the container's environment. */
const KEY = /^[\x21-\x7e]{20,256}$/;

const START_TIMEOUT_MS = 60_000;

/**
 * The arguments for `podman run` that start the proxy container, detached,
 * on the ordinary network, with the admin port published to 127.0.0.1 only
 * (on a free port the runtime picks). Refuses anything unusual. Never throws.
 */
export function modelProxyArgs(runtime: Runtime, request: ModelProxyRequest, envFile?: string): ContainerArgs {
  if (!isPinnedImage(request.image)) {
    return { ok: false, error: `"${request.image}" is not an image pinned by digest (name@sha256:...)` };
  }
  if (request.instance !== undefined && !PROXY_INSTANCE.test(request.instance)) {
    return { ok: false, error: "a proxy's instance is 1 to 16 lower-case letters and digits" };
  }
  if (!isMountSource(request.scripts)) {
    return { ok: false, error: "the proxy's scripts need an absolute path without commas, \"=\" or \".\" segments" };
  }
  if (!KEY.test(request.anthropicKey)) {
    return { ok: false, error: "the API key must be one line of printable characters" };
  }
  if (!SECRET.test(request.adminSecret)) {
    return { ok: false, error: "the admin secret must be 32 to 128 letters, digits, \"-\" or \"_\"" };
  }
  if (Object.keys(request.prices).length === 0) {
    return { ok: false, error: "the model proxy needs the price of at least one model" };
  }
  if (runtime.command === "docker" && envFile === undefined) {
    return { ok: false, error: "with Docker, the model proxy needs an env file for its key" };
  }
  // Where the key and the admin secret come from: never their values.
  const secrets =
    runtime.command === "podman"
      ? SECRETS.flatMap((secret) => ["--secret", `${proxyName(secret.name, request.instance)},type=env,target=${secret.variable}`])
      : ["--env-file", envFile ?? ""];
  return {
    ok: true,
    value: [
      "--detach",
      "--name",
      proxyName(MODEL_PROXY_NAME, request.instance),
      ...hardeningArgs(PROXY_LIMITS),
      "--network",
      OUTBOUND_NETWORK[runtime.command],
      "--publish",
      `127.0.0.1::${MODEL_ADMIN_PORT}`,
      ...secrets,
      "--env",
      `GREENWRIGHT_MODEL_PRICES=${JSON.stringify(request.prices)}`,
      "--mount",
      `type=bind,source=${request.scripts},target=/proxy,readonly`,
      request.image,
      "node",
      "/proxy/main.mjs",
    ],
  };
}

/**
 * Starts the proxy container, replacing any earlier one, connects it to
 * greenwright-model, and returns where sandboxes and the host reach it. A
 * proxy that cannot be fully set up is removed. Never throws; no error
 * contains the key or the secret.
 */
export async function startModelProxy(runtime: Runtime, run: RunProcess, request: ModelProxyRequest): Promise<ModelStartOutcome> {
    // The scripts as the runtime sees them: on Windows, through Podman's machine.
  const scripts = sharedPath(runtime, request.scripts);
  if (!scripts.ok) {
    return { ok: false, error: scripts.error };
  }
  // Checked before anything runs: the name goes into every command below.
  if (request.instance !== undefined && !PROXY_INSTANCE.test(request.instance)) {
    return { ok: false, error: "a proxy's instance is 1 to 16 lower-case letters and digits" };
  }
  const name = proxyName(MODEL_PROXY_NAME, request.instance);
  const exec = (commandArgs: readonly string[], input?: string) =>
    run(runtime.command, commandArgs, { timeoutMs: START_TIMEOUT_MS, ...(input === undefined ? {} : { input }) });
  const fail = async (error: string): Promise<ModelStartOutcome> => {
    await stopModelProxy(runtime, run, request.instance);
    return { ok: false, error };
  };

  await exec(["rm", "--force", name]);
  let started;
  if (runtime.command === "podman") {
    // Replaced on every start, so a changed key takes effect; the value goes on stdin.
    for (const secret of SECRETS) {
      const secretName = proxyName(secret.name, request.instance);
      await exec(["secret", "rm", secretName]);
      const created = await exec(["secret", "create", secretName, "-"], secret.value(request));
      if (!created.ok || created.value.exitCode !== 0) {
        return fail(`could not give the model proxy its ${secretName}`);
      }
    }
    const args = modelProxyArgs(runtime, { ...request, scripts: scripts.value });
    if (!args.ok) {
      return fail(args.error);
    }
    started = await exec(["run", ...args.value]);
  } else {
    // Docker: a private folder and file, removed as soon as the proxy has read them.
    const folder = await mkdtemp(join(tmpdir(), "greenwright-env-"));
    try {
      const envFile = join(folder, "model-proxy.env");
      await writeFile(envFile, SECRETS.map((secret) => `${secret.variable}=${secret.value(request)}\n`).join(""), { mode: 0o600 });
      const args = modelProxyArgs(runtime, { ...request, scripts: scripts.value }, envFile);
      if (!args.ok) {
        return fail(args.error);
      }
      started = await exec(["run", ...args.value]);
    } finally {
      await rm(folder, { recursive: true, force: true });
    }
  }
  if (!started.ok || started.value.exitCode !== 0) {
    // The runtime's own message is not shown: it could repeat the arguments,
    // and with them the key.
    return fail("could not start the model proxy");
  }
  const connected = await exec(["network", "connect", NETWORKS["model-proxy"], name]);
  if (!connected.ok || connected.value.exitCode !== 0) {
    return fail(`could not connect the model proxy to ${NETWORKS["model-proxy"]}`);
  }

  const inspected = await exec(["inspect", "--format", `{{(index .NetworkSettings.Networks "${NETWORKS["model-proxy"]}").IPAddress}}`, name]);
  const address = inspected.ok && inspected.value.exitCode === 0 ? inspected.value.stdout.trim() : "";
  if (isIP(address) !== 4) {
    return fail(`could not find the model proxy's address on ${NETWORKS["model-proxy"]}`);
  }

  // "podman port" prints where the admin port is published, e.g. 127.0.0.1:41234.
  const published = await exec(["port", name, `${MODEL_ADMIN_PORT}/tcp`]);
  const match = published.ok && published.value.exitCode === 0 ? /^127\.0\.0\.1:([0-9]{1,5})$/m.exec(published.value.stdout.trim()) : null;
  if (match === null) {
    return fail("could not find the model proxy's admin port on 127.0.0.1");
  }
  return { ok: true, value: { address, adminUrl: `http://127.0.0.1:${match[1]}` } };
}

/** Stops and removes the proxy container of `instance` (the self-tests' when absent), and with Podman its secrets. */
export async function stopModelProxy(runtime: Runtime, run: RunProcess, instance?: string): Promise<void> {
  if (instance !== undefined && !PROXY_INSTANCE.test(instance)) return;
  await run(runtime.command, ["rm", "--force", proxyName(MODEL_PROXY_NAME, instance)], { timeoutMs: START_TIMEOUT_MS });
  if (runtime.command === "podman") {
    for (const secret of SECRETS) {
      await run(runtime.command, ["secret", "rm", proxyName(secret.name, instance)], { timeoutMs: START_TIMEOUT_MS });
    }
  }
}