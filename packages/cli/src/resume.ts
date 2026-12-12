// Where a retried build carries on (ADR-0007): the last step an earlier
// build of the same spec pushed, read from its commits' run trailers.
// Pure: no I/O, never throws.
import { findRunTrailer } from "@greenwright/github";

/** A pushed step: the cycle (from 1) and its phase. */
export interface PushedStep {
  readonly cycle: number;
  readonly phase: "red" | "green" | "refactor";
}

/**
 * A step name as the build writes it in a trailer: a cycle of the plan (red,
 * green or refactor), or a fix of a review round (red or green; fixes get no
 * refactor phase).
 */
const STEP = /^(?:cycle([1-9][0-9]{0,3})\.(red|green|refactor)|fix([1-9][0-9]?)\.([1-9][0-9]?)\.(red|green))$/;

/** What a branch's commits show: the last step of the plan pushed, and how many rounds of review fixes. */
interface Pushed {
  readonly last: PushedStep;
  readonly rounds: number;
}

/**
 * The steps in `messages` (a branch's commits, oldest first), when they are
 * all steps of the build of `run`, in an order a build pushes them: the
 * plan's cycles (each a red commit, then its green one or none, then its
 * refactor commit or none; cycles that needed no commit skipped, none past
 * `cycles`), then the review fixes, round
 * by round (each fix a red commit, then its green one or none). Undefined for
 * anything else.
 */
function readSteps(messages: readonly string[], run: string, cycles: number): Pushed | undefined {
  let last: PushedStep | undefined;
  let fix: { round: number; number: number; phase: "red" | "green" } | undefined;
  for (const message of messages) {
    const trailer = findRunTrailer(message);
    const step = trailer?.run === run ? STEP.exec(trailer.step) : null;
    if (step === null) {
      return undefined;
    }
    if (step[1] !== undefined) {
      // A cycle of the plan: only before any fix. A green follows its red; a
      // refactor follows its green.
      const cycle = Number(step[1]);
      const phase = step[2] === "green" ? "green" : step[2] === "refactor" ? "refactor" : "red";
      const follows =
        fix === undefined &&
        (phase === "green"
          ? last !== undefined && last.cycle === cycle && last.phase === "red"
          : phase === "refactor"
            ? last !== undefined && last.cycle === cycle && last.phase === "green"
            : cycle <= cycles && (last === undefined || cycle > last.cycle));
      if (!follows) {
        return undefined;
      }
      last = { cycle, phase };
      continue;
    }
    // A review fix: only after the plan's cycles, in rounds that only go up.
    const round = Number(step[3]);
    const number = Number(step[4]);
    const phase = step[5] === "green" ? "green" : "red";
    const follows =
      last !== undefined &&
      (phase === "green"
        ? fix !== undefined && fix.round === round && fix.number === number && fix.phase === "red"
        : fix === undefined || round > fix.round || (round === fix.round && number > fix.number));
    if (!follows) {
      return undefined;
    }
    fix = { round, number, phase };
  }
  return last === undefined ? undefined : { last, rounds: fix?.round ?? 0 };
}

/**
 * The last step of the plan pushed, when `messages` are all steps of the
 * build of `run` in order (readSteps); undefined otherwise: that branch is
 * not carried on from.
 */
export function lastPushedStep(messages: readonly string[], run: string, cycles: number): PushedStep | undefined {
  return readSteps(messages, run, cycles)?.last;
}

/** How many rounds of review fixes the branch holds (0 for none, or for a branch that is not this build's). */
export function pushedFixRounds(messages: readonly string[], run: string): number {
  return readSteps(messages, run, Number.MAX_SAFE_INTEGER)?.rounds ?? 0;
}
