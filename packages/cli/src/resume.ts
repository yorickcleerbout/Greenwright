// Where a retried build carries on (ADR-0007): the last step an earlier
// build of the same spec pushed, read from its commits' run trailers.
// Pure: no I/O, never throws.

/** A pushed step: the cycle (from 1) and its phase. */
export interface PushedStep {
  readonly cycle: number;
  readonly phase: "red" | "green";
}

export function lastPushedStep(messages: readonly string[], run: string, cycles: number): PushedStep | undefined {
  return undefined;
}
