// The spec writer's answer (Section 5.2): accepted only in exactly the shape
// the instructions ask for, never guessed at. Every line is cleaned and put
// on one line; the problem keeps its paragraphs. Greenwright then writes
// SPEC.md from this itself (renderSpec), so the format, and with it the spec
// hash, never depends on how a model lays out Markdown.
import { z } from "zod";
import { formError, readJsonAnswer } from "./answer.js";
import { cleanText, oneLine } from "./text.js";

/** One acceptance criterion: a context, an action, and the outcome a test checks. */
export interface AcceptanceCriterion {
  readonly given: string;
  readonly when: string;
  readonly then: string;
}

/** A spec, as Greenwright keeps it. */
export interface Spec {
  readonly title: string;
  /** One or more paragraphs, separated by one blank line. */
  readonly problem: string;
  readonly acceptanceCriteria: readonly AcceptanceCriterion[];
  readonly nonGoals: readonly string[];
  readonly constraints: readonly string[];
}

/** A spec, or why the answer was refused. The reason never repeats the model's text. */
export type SpecAnswer = { readonly ok: true; readonly value: Spec } | { readonly ok: false; readonly error: string };

/** A line of text: cleaned, on one line, not empty, at most `max` characters. */
const line = (max: number) =>
  z
    .string()
    .transform(oneLine)
    .pipe(z.string().min(1).max(max));

/** Paragraphs: each cleaned onto one line, separated by one blank line; not empty, at most `max` characters. */
const paragraphs = (max: number) =>
  z
    .string()
    .transform((text) =>
      cleanText(text)
        .split(/\n\s*\n/)
        .map(oneLine)
        .filter((paragraph) => paragraph !== "")
        .join("\n\n"),
    )
    .pipe(z.string().min(1).max(max));

const Answer = z
  .strictObject({
    title: line(100),
    problem: paragraphs(2000),
    acceptance_criteria: z.array(z.strictObject({ given: line(400), when: line(400), then: line(400) })).min(1).max(12),
    non_goals: z.array(line(300)).max(8).optional(),
    constraints: z.array(line(300)).max(8).optional(),
  })
  .transform(
    (answer): Spec => ({
      title: answer.title,
      problem: answer.problem,
      acceptanceCriteria: answer.acceptance_criteria,
      nonGoals: answer.non_goals ?? [],
      constraints: answer.constraints ?? [],
    }),
  );

/** Reads the model's answer. Never throws. */
export function parseSpecAnswer(response: unknown): SpecAnswer {
  const answer = readJsonAnswer(response);
  if (!answer.ok) {
    return answer;
  }
  const spec = Answer.safeParse(answer.value);
  return spec.success ? { ok: true, value: spec.data } : { ok: false, error: formError(spec.error) };
}