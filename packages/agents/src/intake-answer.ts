// The intake agent's answer (Section 5): accepted only in exactly the shape
// the instructions ask for, never guessed at. A model that was talked into
// something by the issue usually shows it in its answer's form; and whatever
// it says, only a verdict and short lines of plain text come out of here.
import { z } from "zod";
import { formError, readJsonAnswer } from "./answer.js";
import { oneLine } from "./text.js";

/** What intake decided, with what the author should read: questions to answer, or why the issue was declined. */
export type IntakeDecision =
  | { readonly verdict: "actionable"; readonly summary: string }
  | { readonly verdict: "needs-info"; readonly summary: string; readonly questions: readonly string[] }
  | { readonly verdict: "declined"; readonly summary: string; readonly reason: string };

/** A decision, or why the answer was refused. The reason never repeats the model's text. */
export type IntakeAnswer = { readonly ok: true; readonly value: IntakeDecision } | { readonly ok: false; readonly error: string };

/** A line of text: cleaned, on one line, not empty, at most `max` characters. */
const line = (max: number) =>
  z
    .string()
    .transform(oneLine)
    .pipe(z.string().min(1).max(max));

const Decision = z.discriminatedUnion("verdict", [
  z.strictObject({ verdict: z.literal("actionable"), summary: line(300) }),
  z.strictObject({ verdict: z.literal("needs-info"), summary: line(300), questions: z.array(line(300)).min(1).max(5) }),
  z.strictObject({ verdict: z.literal("declined"), summary: line(300), reason: line(500) }),
]);

/** Reads the model's answer. Never throws. */
export function parseIntakeAnswer(response: unknown): IntakeAnswer {
  const answer = readJsonAnswer(response);
  if (!answer.ok) {
    return answer;
  }
  const decision = Decision.safeParse(answer.value);
  return decision.success ? { ok: true, value: decision.data } : { ok: false, error: formError(decision.error) };
}