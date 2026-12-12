// A reviewer's run (Section 5.5): the agent loop in the reviewer's sandbox
// (the model proxy only, the pull request's code read-only), with the
// reading tools only. What comes back is a model's review, checked by
// parseReviewAnswer before anything is published.
import type { Review, ReviewInput } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { AgentRunDeps } from "./agent-runner.js";

/** The review, and how many turns the model took. */
export type ReviewOutcome = { readonly ok: true; readonly value: { readonly review: Review; readonly turns: number } } | { readonly ok: false; readonly error: string };

export async function reviewWithLens(deps: AgentRunDeps, workspace: string, access: RunAccess, input: ReviewInput, model: string): Promise<ReviewOutcome> {
  return { ok: false, error: "not implemented" };
}
