// The planner's run (Section 5.3): the agent loop in the planner's sandbox
// (the model proxy only, the code read-only), asked to plan SPEC.md. Its
// answer is read strictly and checked against the spec (every test for a
// criterion the spec has, every criterion tested), and PLAN.md is written
// from it by Greenwright, in one fixed format.
import { agentLimits, parsePlanAnswer, planRequest, renderPlan, type Plan } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { AgentRunDeps } from "./agent-runner.js";
import { runUntilUsable } from "./answer-repair.js";

/** The plan, PLAN.md written from it, and how many turns the model took. */
export interface WrittenPlan {
  readonly plan: Plan;
  readonly markdown: string;
  readonly turns: number;
}

/** The same room as the spec writer: the plan needs the tests and the code, not more. The numbers live in agents/planner.md. */
const PLAN_LIMITS = agentLimits("planner");

/**
 * Asks `model` to plan the spec (SPEC.md's text, and how many acceptance
 * criteria it has), reading the checkout in `workspace`, which is the commit
 * `base`: PLAN.md ends with it, so approving the spec freezes it (ADR-0005).
 * Errors are Greenwright's own words. Never throws.
 */
export async function writePlan(
  deps: AgentRunDeps,
  workspace: string,
  access: RunAccess,
  spec: { readonly markdown: string; readonly criteria: number },
  model: string,
  base?: string,
): Promise<{ readonly ok: true; readonly value: WrittenPlan } | { readonly ok: false; readonly error: string }> {
  // A plan that cannot be used (one that misses a criterion, say) goes back to the model with the reason.
  const ran = await runUntilUsable(deps, { profile: "planner", workspace, limits: PLAN_LIMITS }, access, planRequest(spec.markdown, model), (body) =>
    parsePlanAnswer(body, spec.criteria),
  );
  if (!ran.ok) {
    return ran.refused === true ? { ok: false, error: `the planner's answer cannot be used: ${ran.error}` } : ran;
  }
  const plan = ran.value.value;
  return { ok: true, value: { plan, markdown: renderPlan(plan, base), turns: ran.value.turns } };
}
