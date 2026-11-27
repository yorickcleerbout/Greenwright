// The intake agent's answer (Section 5): accepted only in exactly the shape
// the instructions ask for, never guessed at. A model that was talked into
// something by the issue usually shows it in its answer's form; and whatever
// it says, only a verdict and short lines of plain text come out of here.

/** What intake decided, with what the author should read: questions to answer, or why the issue was declined. */
export type IntakeDecision =
  | { readonly verdict: "actionable"; readonly summary: string }
  | { readonly verdict: "needs-info"; readonly summary: string; readonly questions: readonly string[] }
  | { readonly verdict: "declined"; readonly summary: string; readonly reason: string };

/** A decision, or why the answer was refused. The reason never repeats the model's text. */
export type IntakeAnswer = { readonly ok: true; readonly value: IntakeDecision } | { readonly ok: false; readonly error: string };

/**
 * Reads the model's answer.
 *
 * Stub: reads nothing.
 */
export function parseIntakeAnswer(_response: unknown): IntakeAnswer {
  return { ok: false, error: "not implemented yet" };
}