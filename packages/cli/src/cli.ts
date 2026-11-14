// The `greenwright` command: reads the command line and runs the right command.
import type { InitDeps } from "./init.js";

/**
 * Runs the command line `args` and returns the process exit code.
 *
 * Stub: does nothing.
 */
export async function runCli(_args: readonly string[], _deps: InitDeps): Promise<number> {
  return 0;
}