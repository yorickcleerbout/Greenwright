// Where a retried build carries on (ADR-0007): the last step an earlier
// build of the same spec pushed, read from its commits' run trailers.
// Pure: no I/O, never throws.
import { findRunTrailer } from "@greenwright/github";

/** A pushed step: the cycle (from 1) and its phase. */
export interface PushedStep {
  readonly cycle: number;
  readonly phase: "red" | "green";
}

/** A step name as the build writes it in a trailer. */
const STEP = /^cycle([1-9][0-9]{0,3})\.(red|green)$/;

/**
 * The last step pushed, when `messages` (a branch's commits, oldest first)
 * are all steps of the build of `run` (the spec's short hash), in an order a
 * build pushes them: each cycle a red commit, then its green one or none, a
 * later cycle's red after it (cycles that needed no commit are skipped), and
 * none past the plan's `cycles`. Anything else (another spec, a commit made
 * by hand, a gap the build could not have left) is undefined: that branch is
 * not carried on from.
 */
export function lastPushedStep(messages: readonly string[], run: string, cycles: number): PushedStep | undefined {
  let last: PushedStep | undefined;
  for (const message of messages) {
    const trailer = findRunTrailer(message);
    const step = trailer?.run === run ? STEP.exec(trailer.step) : null;
    if (step === null) {
      return undefined;
    }
    const cycle = Number(step[1]);
    const phase = step[2] === "green" ? "green" : "red";
    const follows =
      phase === "green"
        ? last !== undefined && last.cycle === cycle && last.phase === "red"
        : cycle <= cycles && (last === undefined || cycle > last.cycle);
    if (!follows) {
      return undefined;
    }
    last = { cycle, phase };
  }
  return last;
}

export function pushedFixRounds(messages: readonly string[], run: string): number {
  return 0;
}
