// SPEC.md (Section 4.5): written by Greenwright from the parsed spec, in one
// fixed format, never by the model. The same spec therefore always gives the
// same text, byte for byte, so the spec hash (ADR-0005) changes only when the
// spec does. The acceptance criteria are numbered AC1, AC2, ... for the
// planner's test list to refer to.
import type { Spec } from "./spec-answer.js";

/** A list's items as Markdown bullets, or "None." for an empty list, so every SPEC.md has the same sections. */
function bullets(items: readonly string[]): string[] {
  return items.length === 0 ? ["- None."] : items.map((item) => `- ${item}`);
}

/** SPEC.md for `spec`: LF line breaks, ending in one. */
export function renderSpec(spec: Spec): string {
  const criteria = spec.acceptanceCriteria.flatMap((criterion, index) => [
    `### AC${index + 1}`,
    "",
    `- **Given** ${criterion.given}`,
    `- **When** ${criterion.when}`,
    `- **Then** ${criterion.then}`,
    "",
  ]);
  return [
    `# ${spec.title}`,
    "",
    "## Problem",
    "",
    spec.problem,
    "",
    "## Acceptance criteria",
    "",
    ...criteria,
    "## Non-goals",
    "",
    ...bullets(spec.nonGoals),
    "",
    "## Constraints",
    "",
    ...bullets(spec.constraints),
    "",
  ].join("\n");
}
