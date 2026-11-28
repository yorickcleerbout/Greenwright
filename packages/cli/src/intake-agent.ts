// The real intake agent (Section 5.1), as the orchestrator calls it: it reads
// the issue just before the run, asks the model from inside the intake
// sandbox, and returns the verdict with what the author should read. A run
// that cannot be done throws, and the orchestrator records a failed run with
// the message, which is always Greenwright's own words.
import type { IntakeIssue } from "@greenwright/agents";
import type { Agents } from "@greenwright/core";
import type { IntakeRunDeps } from "./intake-runner.js";

/** What the intake agent needs: how to run it, its model, and how to read an issue. */
export interface IntakeAgentDeps extends IntakeRunDeps {
  /** The model the host config gives the intake agent. */
  readonly model: string;
  /** Reads the issue and its comments (without Greenwright's own), just before the run. */
  readonly readIssue: (number: number) => Promise<{ readonly ok: true; readonly value: IntakeIssue } | { readonly ok: false; readonly error: string }>;
}

/**
 * The intake agent.
 *
 * Stub: finds every issue actionable, without asking anything.
 */
export function createIntakeAgent(_deps: IntakeAgentDeps): Agents["intake"] {
  return async () => "actionable";
}