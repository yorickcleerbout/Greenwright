// The builder's run for one phase (Section 5.4): the agent loop in the
// builder's sandbox (the model proxy only, the code read-only), with the
// writing tools. What comes back is untrusted twice over, written by a model
// and printed by a sandbox, so it becomes a commit manifest only through
// parseManifest, and goes on only if the diff policy finds nothing
// (checkManifest). One phase, one manifest, one commit (ADR-0002).
import { agentLimits, buildRequest, parseBuildAnswer, type BuildStep } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import { checkManifest, parseManifest, type DiffPolicy, type Manifest } from "@greenwright/policy";
import { runAgent, type AgentRunDeps } from "./agent-runner.js";

/** The phase's manifest (none when a red or refactor phase changed nothing), and how many turns the model took. */
export interface BuiltPhase {
  readonly manifest: Manifest | undefined;
  readonly turns: number;
}

/** The phase, or why it cannot be committed; `problems` lists what the diff policy found, for the builder's next attempt. */
export type BuildOutcome =
  | { readonly ok: true; readonly value: BuiltPhase }
  | { readonly ok: false; readonly error: string; readonly problems?: readonly string[] };

/**
 * More room than the planner: the builder reads the code, writes it, and
 * reads it again. The read budget stays well inside the model proxy's 1 MB,
 * since the files it writes travel in the same conversation.
 * The numbers live in agents/builder.md, with its instructions.
 */
const BUILD_LIMITS = agentLimits("builder");

/**
 * Asks `model` for one phase of one cycle, reading the checkout in
 * `workspace` (the base with the run's earlier commits), and returns its
 * changes as a checked commit manifest. Errors are Greenwright's own words.
 * Never throws.
 */
export async function buildPhase(
  deps: AgentRunDeps,
  workspace: string,
  access: RunAccess,
  step: BuildStep,
  model: string,
  policy: DiffPolicy,
): Promise<BuildOutcome> {
  const ran = await runAgent(deps, { profile: "builder", workspace, limits: BUILD_LIMITS }, access, buildRequest(step, model));
  if (!ran.ok) {
    return ran;
  }
  const answer = parseBuildAnswer(ran.value.body, step.phase);
  if (!answer.ok) {
    return { ok: false, error: `the builder's answer cannot be used: ${answer.error}` };
  }

  // A refactor may rightly find nothing to improve, and a red phase may find
  // the cycle's test already in the repository (the build notes that for the
  // reviewers); a green phase that changed nothing has not done its work.
  const changes = Array.isArray(ran.value.changes) ? ran.value.changes : [];
  if (changes.length === 0) {
    return step.phase !== "green"
      ? { ok: true, value: { manifest: undefined, turns: ran.value.turns } }
      : { ok: false, error: `the builder changed no files in the ${step.phase} phase` };
  }

  const manifest = parseManifest({ message: answer.value.message, files: changes });
  if (!manifest.ok) {
    return { ok: false, error: `the builder's changes cannot be committed: ${manifest.error}` };
  }
  const problems = checkManifest(manifest.value, policy);
  if (problems.length > 0) {
    return { ok: false, error: `the builder's changes break the diff policy (${problems.length} ${problems.length === 1 ? "problem" : "problems"})`, problems };
  }
  return { ok: true, value: { manifest: manifest.value, turns: ran.value.turns } };
}
