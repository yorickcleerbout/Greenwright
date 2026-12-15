// The builder's answer (Section 5.4): the commit message for the changes the
// agent loop hands back. Accepted only in exactly the shape the instructions
// ask for, and always with the prefix that belongs to the phase, so a red
// commit always says it is one (Section 6.1). The phase is Greenwright's to
// say, not the model's: a message with another prefix, or none, gets the
// phase's one, rather than a whole phase of verified work being thrown away
// over its first words.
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
  const prefixed = withPrefix(message, phase, prefixes);
  return { ok: true, value: { message: withShortSubject(prefixed, prefixes) } };
}

/** A conventional commit type at the start of a message: "feat: ", "fix(cart)!: ", "test(red): ". */
const TYPE = /^[A-Za-z]+(?:\([^()\n]*\))?!?: */;

/**
 * `message` starting with one of the phase's `prefixes`: as it is when it
 * does; otherwise with the type it starts with, if any, replaced by the
 * phase's prefix. A green message whose type was "fix" stays a fix; any other
 * gets the phase's first prefix.
 */
function withPrefix(message: string, phase: BuildPhase, prefixes: readonly string[]): string {
  if (prefixes.some((prefix) => message.startsWith(prefix))) {
    return message;
  }
  const type = TYPE.exec(message)?.[0] ?? "";
  const rest = message.slice(type.length);
  const fix = phase === "green" && /^fix\b/i.test(type) ? prefixes.find((prefix) => prefix.startsWith("fix")) : undefined;
  return `${fix ?? prefixes[0] ?? ""}${rest}`;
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
