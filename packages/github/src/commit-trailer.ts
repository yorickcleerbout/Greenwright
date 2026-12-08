// The run trailer on every commit Greenwright writes (ADR-0007): the last
// line of the message says which run and which step made it, such as
// "Greenwright-Run: 7f3a2c step=cycle3.green". Before pushing a commit,
// Greenwright reads the trailer of the branch's head: finding its own means
// the commit was pushed before a crash, so a retried step never pushes it
// twice. Pure: no I/O, never throws.
import type { Result } from "./result.js";

/** Which run, at which step, wrote a commit. */
export interface RunTrailer {
  readonly run: string;
  readonly step: string;
}

export function renderRunTrailer(trailer: RunTrailer): Result<string> {
  return { ok: false, error: "not implemented" };
}

export function withRunTrailer(message: string, trailer: RunTrailer): Result<string> {
  return { ok: false, error: "not implemented" };
}

export function findRunTrailer(message: string): RunTrailer | undefined {
  return undefined;
}
