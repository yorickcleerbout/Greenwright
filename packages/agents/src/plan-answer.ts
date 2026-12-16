// The planner's answer (Section 5.3): accepted only in exactly the shape the
// instructions ask for, never guessed at. Every line is cleaned and put on
// one line. Beyond its shape, a plan must fit its spec: every test names an
// acceptance criterion the spec has, and every criterion has a test, since
// the builder works through the test list and nothing else.
import { z } from "zod";
import { formError, readJsonAnswer } from "./answer.js";
import { oneLine } from "./text.js";

/** One test of the test list: one red-green-refactor cycle. */
export interface PlannedTest {
  readonly name: string;
  /** The acceptance criterion it checks: AC1, AC2, ... as SPEC.md numbers them. */
  readonly criterion: string;
  /** How it fails before the change: the expected failure signature (Section 6.3). */
  readonly failure: string;
}

/** A plan, as Greenwright keeps it. */
export interface Plan {
  readonly tests: readonly PlannedTest[];
  readonly files: readonly string[];
  readonly risks: readonly string[];
  readonly dependencies: readonly { readonly name: string; readonly reason: string }[];
  readonly exempt: readonly { readonly task: string; readonly reason: string }[];
  /** Only when the repository has no test setup yet (Section 6.6). */
  readonly bootstrap?: { readonly framework: string; readonly reason: string };
  readonly estimate: { readonly tokens: number; readonly minutes: number };
}

/** A plan, or why the answer was refused. The reason never repeats the model's text. */
export type PlanAnswer = { readonly ok: true; readonly value: Plan } | { readonly ok: false; readonly error: string };

/** A line of text: cleaned, on one line, not empty, at most `max` characters. */
const line = (max: number) => z.string().transform(oneLine).pipe(z.string().min(1).max(max));

/** A whole number from 1 to `max`. */
const count = (max: number) => z.number().int().min(1).max(max);

const Answer = z
  .strictObject({
    tests: z
      .array(z.strictObject({ name: line(200), criterion: z.string().regex(/^AC[1-9][0-9]?$/), failure: line(300) }))
      .min(1)
      .max(20),
    files: z.array(line(200)).max(30).optional(),
    risks: z.array(line(300)).max(10).optional(),
    dependencies: z
      .array(z.strictObject({ name: line(100), reason: line(300) }))
      .max(10)
      .optional(),
    exempt: z
      .array(z.strictObject({ task: line(300), reason: line(300) }))
      .max(10)
      .optional(),
    bootstrap: z.strictObject({ framework: line(100), reason: line(300) }).optional(),
    // Generous upper bounds: an estimate is shown to the maintainer, and the
    // budgets, not the estimate, stop a run.
    estimate: z.strictObject({ tokens: count(20_000_000), minutes: count(1440) }),
  })
  .transform((answer): Plan => ({
    tests: answer.tests,
    files: answer.files ?? [],
    risks: answer.risks ?? [],
    dependencies: answer.dependencies ?? [],
    exempt: answer.exempt ?? [],
    ...(answer.bootstrap === undefined ? {} : { bootstrap: answer.bootstrap }),
    estimate: answer.estimate,
  }));

/** Reads the model's answer for a spec with `criteria` acceptance criteria. Never throws. */
export function parsePlanAnswer(response: unknown, criteria: number): PlanAnswer {
  const answer = readJsonAnswer(response);
  if (!answer.ok) {
    return answer;
  }
  const plan = Answer.safeParse(answer.value);
  if (!plan.success) {
    return { ok: false, error: formError(plan.error) };
  }
  const tested = new Set(plan.data.tests.map((test) => test.criterion));
  for (const criterion of tested) {
    if (Number(criterion.slice(2)) > criteria) {
      return { ok: false, error: `the plan tests ${criterion}, which the spec does not have (it has AC1 to AC${criteria})` };
    }
  }
  for (let number = 1; number <= criteria; number += 1) {
    if (!tested.has(`AC${number}`)) {
      return { ok: false, error: `the plan has no test for AC${number}` };
    }
  }
  return { ok: true, value: plan.data };
}
