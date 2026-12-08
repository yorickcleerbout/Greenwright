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
  return { ok: true, value: { message: withShortSubject(message, prefixes) } };
}

/**
 * The message with a first line of at most 72 characters. Models often write
 * a longer one, and refusing it would throw away a whole phase of work over
 * a line break. So a long first line is cut at its last word that fits,
 * marked with "…", and kept whole as the body's first paragraph: nothing the
 * model wrote is lost, and the phase's prefix stays.
 */
function withShortSubject(message: string, prefixes: readonly string[]): string {
  const breakAt = message.indexOf("\n");
  const first = breakAt === -1 ? message : message.slice(0, breakAt);
  if (first.length <= MAX_SUBJECT) {
    return message;
  }
  const rest = breakAt === -1 ? "" : message.slice(breakAt);
  const prefix = prefixes.find((candidate) => first.startsWith(candidate)) ?? "";
  const space = first.slice(0, MAX_SUBJECT).lastIndexOf(" ");
  const cut = space > prefix.length ? first.slice(0, space).trimEnd() : first.slice(0, MAX_SUBJECT - 1);
  return `${cut}…\n\n${first}${rest}`;
}
