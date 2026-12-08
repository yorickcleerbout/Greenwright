// The builder's answer (Section 5.4): the commit message for the changes the
// agent loop hands back. Accepted only in exactly the shape the instructions
// ask for, and only with the prefix that belongs to the phase, so a red
// commit always says it is one (Section 6.1).
import { z } from "zod";
import { formError, readJsonAnswer } from "./answer.js";
import type { BuildPhase } from "./build-request.js";
import { cleanText } from "./text.js";

/** The commit message, or why the answer was refused. The reason never repeats the model's text. */
export type BuildAnswer = { readonly ok: true; readonly value: { readonly message: string } } | { readonly ok: false; readonly error: string };

/** The prefixes a phase's commit message may start with (Section 6.1). */
const PREFIXES: Readonly<Record<BuildPhase, readonly string[]>> = {
  red: ["test(red): "],
  green: ["feat(green): ", "fix(green): "],
  refactor: ["refactor: "],
};

/** The longest first line, as git's conventions (and parseManifest) have it. */
const MAX_SUBJECT = 72;

// Cleaned first, then checked: what is checked is what will be committed.
const Answer = z.strictObject({
  message: z
    .string()
    .transform((message) => cleanText(message).trimEnd())
    .pipe(z.string().min(1).max(10_000)),
});

/** Reads the model's answer for a `phase`. Never throws. */
export function parseBuildAnswer(response: unknown, phase: BuildPhase): BuildAnswer {
  const answer = readJsonAnswer(response);
  if (!answer.ok) {
    return answer;
  }
  const parsed = Answer.safeParse(answer.value);
  if (!parsed.success) {
    return { ok: false, error: formError(parsed.error) };
  }
  const { message } = parsed.data;
  const prefixes = PREFIXES[phase];
  if (!prefixes.some((prefix) => message.startsWith(prefix))) {
    const named = prefixes.map((prefix) => `"${prefix}"`).join(" or ");
    return { ok: false, error: `the commit message of a ${phase} phase must start with ${named}` };
  }
  if ((message.split("\n")[0] ?? "").length > MAX_SUBJECT) {
    return { ok: false, error: `the commit message's first line is longer than ${MAX_SUBJECT} characters` };
  }
  return { ok: true, value: { message } };
}
