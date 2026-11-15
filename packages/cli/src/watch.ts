// `greenwright watch`: polls one repository for issues with the trigger label,
// and reports issues that get the label or lose it, until stopped.
import type { RepoRef } from "@greenwright/github";
import type { CheckDeps } from "./check.js";

/** What `greenwright watch` needs from the outside world. */
export type WatchDeps = CheckDeps & {
  /** Waits `ms` milliseconds, or less if `signal` is aborted. Tests pass one that does not wait. */
  readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  /** Aborted when the user presses Ctrl+C. */
  readonly signal: AbortSignal;
};

/** What `greenwright watch` was asked to do. */
export interface WatchOptions {
  readonly repo: RepoRef;
  /** The trigger label. */
  readonly label: string;
  /** Time between polls while all is well. */
  readonly intervalMs: number;
}

/**
 * Runs `greenwright watch` until `deps.signal` is aborted; returns the exit code.
 *
 * Stub: does nothing.
 */
export async function runWatch(_deps: WatchDeps, _options: WatchOptions): Promise<number> {
  return 1;
}