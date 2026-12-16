// A reviewer's run (Section 5.5): the agent loop in the reviewer's sandbox
// (the model proxy only, the pull request's code read-only), with the
// reading tools only. What comes back is a model's review, checked by
// parseReviewAnswer before anything is published.
import { agentLimits, parseReviewAnswer, reviewRequest, type Review, type ReviewInput } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { AgentRunDeps } from "./agent-runner.js";
import { runUntilUsable } from "./answer-repair.js";

/** As for the spec writer: a reviewer reads, but writes nothing back but its answer. The numbers live in agents/reviewer.md. */
const REVIEW_LIMITS = agentLimits("reviewer");

/** The review, and how many turns the model took. */
export type ReviewOutcome =
  { readonly ok: true; readonly value: { readonly review: Review; readonly turns: number } } | { readonly ok: false; readonly error: string };

/**
 * Asks `model` for the review of the lens in `input`, reading the pull
 * request's code in `workspace`. Errors are Greenwright's own words, naming
 * the lens. Never throws.
 */
export async function reviewWithLens(deps: AgentRunDeps, workspace: string, access: RunAccess, input: ReviewInput, model: string): Promise<ReviewOutcome> {
  // A review that cannot be used (a verdict that does not match its findings, say) goes back with the reason.
  const ran = await runUntilUsable(deps, { profile: "reviewer", workspace, limits: REVIEW_LIMITS }, access, reviewRequest(input, model), parseReviewAnswer);
  if (!ran.ok) {
    return ran.refused === true ? { ok: false, error: `the ${input.lens.name} reviewer's answer cannot be used: ${ran.error}` } : ran;
  }
  return { ok: true, value: { review: ran.value.value, turns: ran.value.turns } };
}
