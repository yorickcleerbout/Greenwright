// `greenwright check`: is this machine set up correctly? Reads the host config
// and the private key with all their checks, then asks GitHub "which App am I?".
import type { InitDeps } from "./init.js";

/** What `greenwright check` needs from the outside world: no browser. */
export type CheckDeps = Pick<InitDeps, "home" | "env" | "fetch" | "print">;

/**
 * Runs `greenwright check` and returns the process exit code (0 means all good).
 *
 * Stub: fails straight away.
 */
export async function runCheck(_deps: CheckDeps): Promise<number> {
  return 1;
}