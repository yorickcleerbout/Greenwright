// `greenwright doctor`: checks the whole setup on this machine, one line per
// check, and keeps going after a problem so that one run shows everything
// that needs fixing. Nothing is changed, apart from upgrading an old store.
import type { CheckDeps } from "./check.js";

/** What `greenwright doctor` needs from the outside world. */
export type DoctorDeps = CheckDeps & {
  /** The Node.js version to judge; the running one unless given (tests give others). */
  readonly nodeVersion?: string;
};

/**
 * Runs `greenwright doctor`; returns 0 if nothing is wrong, 1 otherwise.
 *
 * Stub: checks nothing.
 */
export async function runDoctor(_deps: DoctorDeps): Promise<number> {
  return 1;
}