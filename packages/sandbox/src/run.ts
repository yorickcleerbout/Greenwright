// Running one sandbox: the hardened arguments from containerArgs, a wall-clock
// limit, and cleanup that always happens.
import { containerArgs, type SandboxRequest } from "./container-args.js";
import { sharedPath } from "./host-paths.js";
import type { ProcessResult, RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** How a sandbox run ended, or why it could not start. */
export type SandboxOutcome = { readonly ok: true; readonly value: ProcessResult } | { readonly ok: false; readonly error: string };

/** Removing a container is quick; this only bounds a runtime that hangs. */
const CLEANUP_TIMEOUT_MS = 30_000;

/**
 * Runs the sandbox described by `request` with a wall-clock limit. When the
 * limit runs out, the runtime's own command is killed, but the container may
 * live on without it, so it is removed by name. Never throws.
 */
export async function runSandbox(
  runtime: Runtime,
  request: SandboxRequest,
  run: RunProcess,
  options: { readonly timeoutMs: number; readonly sleep?: (ms: number) => Promise<void> },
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
    const result = await run(runtime.command, ["run", ...args.value], {
    timeoutMs: options.timeoutMs,
    ...(request.input === undefined ? {} : { input: request.input }),
  });
  if (result.ok && !result.value.timedOut) {
    return result;
  }

  // Timed out, or the runtime's command could not even be started: make sure
  // no container is left running under this name.
  await run(runtime.command, ["rm", "--force", request.name], { timeoutMs: CLEANUP_TIMEOUT_MS });
  return result;
}