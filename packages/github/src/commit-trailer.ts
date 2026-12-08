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

/** The same values a marker allows (marker.ts): nothing that could add a word to the line. */
const RUN = /^[a-z0-9]{4,32}$/;
const STEP = /^[a-z0-9][a-z0-9.-]{0,63}$/;

/** Exactly what renderRunTrailer writes, as the whole last line. */
const TRAILER = /^Greenwright-Run: ([a-z0-9]{4,32}) step=([a-z0-9][a-z0-9.-]{0,63})$/;

/** The trailer line, or an error if a value is not plain. */
export function renderRunTrailer(trailer: RunTrailer): Result<string> {
  if (!RUN.test(trailer.run) || !STEP.test(trailer.step)) {
    return { ok: false, error: `not a valid run trailer: ${JSON.stringify(trailer)}` };
  }
  return { ok: true, value: `Greenwright-Run: ${trailer.run} step=${trailer.step}` };
}

/**
 * The message with the trailer as its own last paragraph. The message comes
 * from a sandbox, so a model wrote it: one that already names a run (in any
 * case) is refused, or a builder could make its commit look like another
 * step that was already pushed, and have that step skipped.
 */
export function withRunTrailer(message: string, trailer: RunTrailer): Result<string> {
  if (/greenwright-run:/i.test(message)) {
    return { ok: false, error: "a commit message may not contain a Greenwright-Run trailer of its own" };
  }
  const line = renderRunTrailer(trailer);
  if (!line.ok) {
    return line;
  }
  return { ok: true, value: `${message.trimEnd()}\n\n${line.value}\n` };
}

/**
 * The run trailer of a commit message, or undefined. Only the message's last
 * line counts, and only in exactly the form renderRunTrailer writes: a
 * trailer quoted higher up (a revert, say) is not this commit's.
 */
export function findRunTrailer(message: string): RunTrailer | undefined {
  const last = message.trimEnd().split("\n").at(-1) ?? "";
  const match = TRAILER.exec(last);
  if (match === null) {
    return undefined;
  }
  const [, run = "", step = ""] = match;
  return { run, step };
}
