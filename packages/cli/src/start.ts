// `greenwright start`: every repository the host config lists, served by one
// process (ADR-0023).
import type { WatchDeps } from "./watch.js";

/** What `greenwright start` was asked to do. */
export interface StartOptions {
  /** The trigger label, the same in every repository. */
  readonly label: string;
  /** Time between each repository's polls while all is well. */
  readonly intervalMs: number;
}

/** Runs `greenwright start` until `deps.signal` is aborted; returns the exit code. */
export async function runStart(deps: WatchDeps, options: StartOptions): Promise<number> {
  return 1;
}
