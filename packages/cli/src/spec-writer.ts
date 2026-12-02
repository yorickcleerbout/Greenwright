// The spec writer's run (Section 5.2): the agent loop in the spec writer's
// sandbox (the model proxy only, the code read-only), asked with the spec
// request. Its answer is read strictly, and SPEC.md is written from it by
// Greenwright, in one fixed format.
import { parseSpecAnswer, renderSpec, specRequest, type IntakeIssue, type Spec } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import { runAgent, type AgentRunDeps } from "./agent-runner.js";

/** The spec, SPEC.md written from it, and how many turns the model took. */
export interface WrittenSpec {
  readonly spec: Spec;
  readonly markdown: string;
  readonly turns: number;
}

/** Enough to read a repository's guidance and the code an issue is about, well inside the model proxy's 1 MB. */
const SPEC_LIMITS = { maxTurns: 25, readBudget: 400_000 };

/**
 * Asks `model` to write the spec for `issue`, reading the checkout in
 * `workspace`. Errors are Greenwright's own words. Never throws.
 * after /wright revise, with the maintainer's notes and the spec they revise.
 */
export async function writeSpec(
  deps: AgentRunDeps,
  workspace: string,
  access: RunAccess,
  issue: IntakeIssue,
  model: string,
  revision?: { readonly notes: string; readonly previous?: string },
): Promise<{ readonly ok: true; readonly value: WrittenSpec } | { readonly ok: false; readonly error: string }> {
  const ran = await runAgent(deps, { profile: "spec-writer", workspace, limits: SPEC_LIMITS }, access, specRequest(issue, model, revision));
  if (!ran.ok) {
    return ran;
  }
  const spec = parseSpecAnswer(ran.value.body);
  if (!spec.ok) {
    return { ok: false, error: `the spec writer's answer cannot be used: ${spec.error}` };
  }
  return { ok: true, value: { spec: spec.value, markdown: renderSpec(spec.value), turns: ran.value.turns } };
}