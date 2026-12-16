// Both proxies for watch (Section 8.4): the egress proxy, through which
// install sandboxes reach package registries, and the model proxy, through
// which agents reach their models with a run token instead of the API key.
// Started once when watch starts, stopped when it ends.
import type { RepoRef } from "@greenwright/github";
import { createHash, randomBytes } from "node:crypto";
import { chmod, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAdminClient, writeModelProxyScripts, type AdminClient, type ModelPrice } from "@greenwright/proxy";
import {
  DEFAULT_REGISTRIES,
  detectRuntime,
  egressProxyEnv,
  ensureNetworks,
  modelProxyUrl,
  startEgressProxy,
  startModelProxy,
  stopEgressProxy,
  stopModelProxy,
  writeEgressProxyScripts,
  type RunProcess,
  type Runtime,
} from "@greenwright/sandbox";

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
  /** Which watch process the proxies belong to (proxyInstance), in their names. */
  readonly instance?: string;
}

/**
 * The suffix for the proxies of the watch process serving `repo`: ten hex
 * characters of a hash of its name, in lower case as GitHub ignores case.
 * One per repository, so watch processes for two repositories never replace
 * each other's proxies (the second used to remove the first's, which then
 * failed with "the model proxy's admin server could not be reached"), while
 * a restarted process for the same repository still clears its own leftovers.
 */
export function proxyInstance(repo: RepoRef): string {
  return createHash("sha256").update(`${repo.owner}/${repo.name}`.toLowerCase()).digest("hex").slice(0, 10);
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

/** The admin server needs a moment after its container starts: 20 tries, half a second apart. */
const READY_ATTEMPTS = 20;
const READY_INTERVAL_MS = 500;
/** A run that is never granted: revoking it is harmless, and proves the admin server answers. */
const READY_CHECK_RUN = "greenwright-ready-check";

/** Both proxies, running, or why they could not start. */
export type ProxiesOutcome = { readonly ok: true; readonly value: RunningProxies } | { readonly ok: false; readonly error: string };

/**
 * Starts both proxies: finds the runtime, makes sure the sandbox networks are
 * right, writes the proxies' scripts, starts the egress proxy and then the
 * model proxy, and waits until the model proxy's admin server answers. On any
 * failure, whatever was started is removed again. Never throws.
 */
export async function startProxies(deps: ProxiesDeps, request: ProxiesRequest): Promise<ProxiesOutcome> {
  const { run } = deps;
  const wait = deps.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

  const runtime = await detectRuntime(run);
  if (!runtime.ok) {
    return runtime;
  }
  const networks = await ensureNetworks(runtime.value, run);
  if (!networks.ok) {
    return networks;
  }

  // The scripts live in a folder of their own, readable by the proxies'
  // unprivileged user, and removed when the proxies stop.
  const scratch = await mkdtemp(join(tmpdir(), "greenwright-proxies-"));
  const removeScratch = () => rm(scratch, { recursive: true, force: true }).catch(() => {});
  let egressStarted = false;
  let modelStarted = false;
  const stopAll = async () => {
    if (modelStarted) await stopModelProxy(runtime.value, run, request.instance);
    if (egressStarted) await stopEgressProxy(runtime.value, run, request.instance);
    modelStarted = false;
    egressStarted = false;
    await removeScratch();
  };

  try {
    await chmod(scratch, 0o755);
    const egressScripts = join(scratch, "egress");
    const modelScripts = join(scratch, "model");
    const written = [await writeEgressProxyScripts(egressScripts), await writeModelProxyScripts(modelScripts)].find((outcome) => !outcome.ok);
    if (written !== undefined && !written.ok) {
      await stopAll();
      return { ok: false, error: written.error };
    }

    const instance = request.instance === undefined ? {} : { instance: request.instance };
    const egress = await startEgressProxy(runtime.value, run, { image: request.image, scripts: egressScripts, allowlist: DEFAULT_REGISTRIES, ...instance });
    if (!egress.ok) {
      await stopAll();
      return egress;
    }
    egressStarted = true;

    // A new secret for every start: only this process can talk to the admin server.
    const adminSecret = randomBytes(32).toString("base64url");
    const model = await startModelProxy(runtime.value, run, {
      image: request.image,
      scripts: modelScripts,
      anthropicKey: request.anthropicKey,
      adminSecret,
      prices: request.prices,
      ...instance,
    });
    if (!model.ok) {
      await stopAll();
      return model;
    }
    modelStarted = true;

    const admin = createAdminClient(model.value.adminUrl, adminSecret, deps.fetch);
    let ready = await admin.revoke(READY_CHECK_RUN);
    for (let attempt = 1; attempt < READY_ATTEMPTS && !ready.ok; attempt += 1) {
      await wait(READY_INTERVAL_MS);
      ready = await admin.revoke(READY_CHECK_RUN);
    }
    if (!ready.ok) {
      await stopAll();
      return { ok: false, error: "the model proxy's admin server did not answer" };
    }

    return {
      ok: true,
      value: {
        runtime: runtime.value,
        admin,
        modelUrl: modelProxyUrl(model.value.address),
        egressEnv: egressProxyEnv(egress.value.address),
        stop: stopAll,
      },
    };
  } catch (error) {
    await stopAll();
    return { ok: false, error: `could not start the proxies: ${error instanceof Error ? error.message : String(error)}` };
  }
}
