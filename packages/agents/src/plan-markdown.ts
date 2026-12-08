// PLAN.md (Section 4.5): written by Greenwright from the parsed plan, in one
// fixed format, never by the model, for the same reason as SPEC.md: the same
// plan always gives the same text, so the spec hash (ADR-0005), taken over
// SPEC.md and PLAN.md together, changes only when they do. Every section is
// always there, with "None." when it is empty.
import type { Plan, PlannedTest } from "./plan-answer.js";

/** A list's items as Markdown bullets, or "None." for an empty list. */
function bullets(items: readonly string[]): string[] {
  return items.length === 0 ? ["- None."] : items.map((item) => `- ${item}`);
}

/** A whole number with thousands separated by commas, the same on every machine (no locale). */
function grouped(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** PLAN.md for `plan`: LF line breaks, ending in one. */
export function renderPlan(plan: Plan, base?: string): string {
  const tests = plan.tests.flatMap((test, index) => [`${index + 1}. **${test.name}** (${test.criterion})`, `   Fails first with: ${test.failure}`]);
  return [
    "# Plan",
    "",
    "## Test list",
    "",
    "Each test is one red-green-refactor cycle, simplest first.",
    "",
    ...tests,
    "",
    "## Test framework bootstrap",
    "",
    ...bullets(plan.bootstrap === undefined ? [] : [`${plan.bootstrap.framework}: ${plan.bootstrap.reason}`]),
    "",
    "## Files likely to change",
    "",
    ...bullets(plan.files),
    "",
    "## Risks",
    "",
    ...bullets(plan.risks),
    "",
    "## New dependencies",
    "",
    ...bullets(plan.dependencies.map((dependency) => `${dependency.name}: ${dependency.reason}`)),
    "",
    "## Exempt tasks",
    "",
    ...bullets(plan.exempt.map((task) => `${task.task}: ${task.reason}`)),
    "",
    "## Estimate",
    "",
    `- Tokens: ${grouped(plan.estimate.tokens)}`,
    `- Runtime: ${plan.estimate.minutes} ${plan.estimate.minutes === 1 ? "minute" : "minutes"}`,
    "",
  ].join("\n");
}

/** What the builder reads back from an approved PLAN.md. */
export interface PlanForBuild {
  readonly tests: readonly PlannedTest[];
  readonly base: string | undefined;
}

export function readPlan(markdown: string): PlanForBuild | undefined {
  return undefined;
}
