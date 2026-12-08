// The builder's run for one phase (Section 5.4): the agent loop in the
// builder's sandbox (the model proxy only, the code read-only), with the
// writing tools. What comes back is untrusted twice over, written by a model
// and printed by a sandbox, so it becomes a commit manifest only through
// parseManifest, and goes on only if the diff policy finds nothing
// (checkManifest). One phase, one manifest, one commit (ADR-0002).
import type { BuildStep } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { DiffPolicy, Manifest } from "@greenwright/policy";
import type { AgentRunDeps } from "./agent-runner.js";

/** The phase's manifest (none when a refactor changed nothing), and how many turns the model took. */
export interface BuiltPhase {
  readonly manifest: Manifest | undefined;
  readonly turns: number;
}

/** The phase, or why it cannot be committed; `problems` lists what the diff policy found, for the builder's next attempt. */
export type BuildOutcome =
  | { readonly ok: true; readonly value: BuiltPhase }
  | { readonly ok: false; readonly error: string; readonly problems?: readonly string[] };

export async function buildPhase(
  deps: AgentRunDeps,
  workspace: string,
  access: RunAccess,
  step: BuildStep,
  model: string,
  policy: DiffPolicy,
): Promise<BuildOutcome> {
  return { ok: false, error: "not implemented" };
}
