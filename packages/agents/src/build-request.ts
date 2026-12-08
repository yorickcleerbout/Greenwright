// The builder's request (Section 5.4): what it asks the model for one phase
// of one cycle. The model reads the repository and changes it through the
// agent loop's tools (ADR-0017, ADR-0018); every change stays in the loop's
// memory and leaves as one commit manifest. SPEC.md and PLAN.md are the
// approved ones, frozen at approval (ADR-0005), but they were written from
// someone else's issue, so they reach the model as data, like the verifier's
// report on an earlier attempt. The instructions are fixed text.
import type { MessagesRequest } from "./intake-request.js";
import type { PlannedTest } from "./plan-answer.js";

/** A phase of a red-green-refactor cycle (Section 6.1). */
export type BuildPhase = "red" | "green" | "refactor";

/** One phase of one cycle, with what the builder works from. */
export interface BuildStep {
  /** The approved SPEC.md and PLAN.md. */
  readonly spec: string;
  readonly plan: string;
  /** Which test of the test list this cycle is about, counting from 1, and the test itself. */
  readonly cycle: number;
  readonly test: PlannedTest;
  readonly phase: BuildPhase;
  /** What the verifier reported about the last attempt at this phase, when it was refused. */
  readonly feedback?: string;
}

export const BUILD_MAX_TOKENS = 0;
export const BUILD_MAX_FEEDBACK = 0;
export const BUILD_SYSTEM = "";

export function buildRequest(step: BuildStep, model: string): MessagesRequest {
  return { model: "", max_tokens: 0, system: "", messages: [{ role: "user", content: "{}" }] };
}
