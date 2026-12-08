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

/**
 * PLAN.md for `plan`: LF line breaks, ending in one. With `base`, it ends
 * with the commit the plan was written against: the spec hash covers it, so
 * approving the spec freezes the code the builder starts from (ADR-0005).
 */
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
    ...(base === undefined ? [] : ["## Base commit", "", `- ${base}`, ""]),
  ].join("\n");
}

/** What the builder reads back from an approved PLAN.md. */
export interface PlanForBuild {
  readonly tests: readonly PlannedTest[];
  readonly base: string | undefined;
}

/** The test list as renderPlan writes it, up to the next section. */
const TEST_LIST = /^# Plan\n\n## Test list\n\nEach test is one red-green-refactor cycle, simplest first\.\n\n([\s\S]*?\n)\n## Test framework bootstrap\n/;
/** One test: its line and its failure line. The name ends at the last "** (AC", since only a criterion follows it. */
const TEST = /^(\d+)\. \*\*(.*)\*\* \((AC[1-9][0-9]?)\)\n {3}Fails first with: (.*)$/;
/** The base commit section, at the very end. */
const BASE = /\n## Base commit\n\n- ([0-9a-f]{40}|[0-9a-f]{64})\n$/;

/**
 * The test list and the base commit of a PLAN.md that renderPlan wrote, or
 * undefined for any other text. The builder reads the approved plan from the
 * spec comment with this, after its hash proved it is the approved one.
 */
export function readPlan(markdown: string): PlanForBuild | undefined {
  const list = TEST_LIST.exec(markdown)?.[1];
  if (list === undefined) {
    return undefined;
  }
  const lines = list.replace(/\n$/, "").split("\n");
  if (lines.length % 2 !== 0) {
    return undefined;
  }
  const tests: PlannedTest[] = [];
  for (let index = 0; index < lines.length; index += 2) {
    const match = TEST.exec(`${lines[index] ?? ""}\n${lines[index + 1] ?? ""}`);
    if (match === null || Number(match[1]) !== tests.length + 1) {
      return undefined;
    }
    tests.push({ name: match[2] ?? "", criterion: match[3] ?? "", failure: match[4] ?? "" });
  }
  // Without a base section, PLAN.md must end as renderPlan ends it without one.
  const base = BASE.exec(markdown)?.[1];
  if (base === undefined && /\n## Base commit\n/.test(markdown)) {
    return undefined;
  }
  return tests.length === 0 ? undefined : { tests, base };
}
