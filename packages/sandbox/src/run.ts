// Running one sandbox: the hardened arguments from containerArgs, a wall-clock
// limit, and cleanup that always happens.
import { containerArgs, type SandboxRequest } from "./container-args.js";
import type { ProcessResult, RunProcess } from "./process.js";
import type { Runtime } from "./runtime.js";

/** How a sandbox run ended, or why it could not start. */
export type SandboxOutcome = { readonly ok: true; readonly value: ProcessResult } | { readonly ok: false; readonly error: string };

/**
 * Runs the sandbox described by `request`.
 *
 * Stub: runs nothing.
 */
export async function runSandbox(
  _runtime: Runtime,
  _request: SandboxRequest,
  _run: RunProcess,
  _options: { readonly timeoutMs: number },
): Promise<SandboxOutcome> {
  return { ok: false, error: "not implemented yet" };
}