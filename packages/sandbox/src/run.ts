// Running one sandbox: the hardened arguments from containerArgs, a wall-clock
// limit, and cleanup that always happens.
import { containerArgs, type SandboxRequest } from "./container-args.js";
import { sharedPath } from "./host-paths.js";
import type { ProcessOptions, ProcessResult, RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** How a sandbox run ended, or why it could not start. */
export type SandboxOutcome = { readonly ok: true; readonly value: ProcessResult } | { readonly ok: false; readonly error: string };

/** Removing a container is quick; this only bounds a runtime that hangs. */
const CLEANUP_TIMEOUT_MS = 30_000;

/** The exit code of the container runtime's own failure: the container never ran. */
const RUNTIME_FAILED = 125;
/** The waits before starting a sandbox again after RUNTIME_FAILED: two retries. */
const START_RETRY_WAITS_MS = [2000, 5000] as const;

/**
 * Runs the sandbox described by `request` with a wall-clock limit. When the
 * limit runs out, the runtime's own command is killed, but the container may
 * live on without it, so it is removed by name. `onLine` is told what the
 * container prints as it prints it, unchecked. A sandbox the runtime could
 * not start is started again, twice at most. Never throws.
 */
export async function runSandbox(
  runtime: Runtime,
  request: SandboxRequest,
  run: RunProcess,
  options: { readonly timeoutMs: number; readonly sleep?: (ms: number) => Promise<void>; readonly onLine?: ProcessOptions["onLine"] },
): Promise<SandboxOutcome> {
  // The checkout, the dependencies and the outputs as the runtime sees them: on Windows,
  // through Podman's machine (ADR-0015). Translated paths are checked again
  // by containerArgs, like every mount.
  const shared: { workspace?: string; dependencies?: string; outputs?: string } = {};
  for (const key of ["workspace", "dependencies", "outputs"] as const) {
    const path = request[key];
    if (path !== undefined) {
      const translated = sharedPath(runtime, path);
      if (!translated.ok) {
        return { ok: false, error: translated.error };
      }
      shared[key] = translated.value;
    }
  }
  // Under Podman, the sandbox's user is the host user outside the container,
  // so the run's private folders can be mounted (Docker has no such mapping).
  const args = containerArgs({ ...request, ...shared }, { mapUserToHost: runtime.command === "podman" });
  if (!args.ok) {
    return args;
  }
  const start = () =>
    run(runtime.command, ["run", ...args.value], {
      timeoutMs: options.timeoutMs,
      ...(request.input === undefined ? {} : { input: request.input }),
      ...(options.onLine === undefined ? {} : { onLine: options.onLine }),
    });
  // Exit code 125 is the container runtime's own failure (Podman and Docker
  // alike): the container never started, so its program did nothing, and
  // starting it again is safe. It is usually a moment's trouble: a storage
  // lock held by another command, a Podman machine still waking up, a name
  // not yet freed by a container that just ended. Any other exit code is the
  // program's own, and stands.
  const sleep = options.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let result = await start();
  for (const wait of START_RETRY_WAITS_MS) {
    if (!(result.ok && result.value.exitCode === RUNTIME_FAILED)) break;
    await run(runtime.command, ["rm", "--force", request.name], { timeoutMs: CLEANUP_TIMEOUT_MS, cleanup: true });
    await sleep(wait);
    result = await start();
  }
  if (result.ok && !result.value.timedOut) {
    return result;
  }

  // Timed out, stopped, or the runtime's command could not even be started: make sure
  // no container is left running under this name.
  await run(runtime.command, ["rm", "--force", request.name], { timeoutMs: CLEANUP_TIMEOUT_MS, cleanup: true });
  return result;
}
