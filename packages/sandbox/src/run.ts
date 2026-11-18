// Running one sandbox: the hardened arguments from containerArgs, a wall-clock
// limit, and cleanup that always happens.
import { containerArgs, type SandboxRequest } from "./container-args.js";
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
  options: { readonly timeoutMs: number },
): Promise<SandboxOutcome> {
  const args = containerArgs(request);
  if (!args.ok) {
    return args;
  }
  const result = await run(runtime.command, ["run", ...args.value], { timeoutMs: options.timeoutMs });
  if (result.ok && !result.value.timedOut) {
    return result;
  }

  // Timed out, or the runtime's command could not even be started: make sure
  // no container is left running under this name.
  await run(runtime.command, ["rm", "--force", request.name], { timeoutMs: CLEANUP_TIMEOUT_MS });
  return result;
}