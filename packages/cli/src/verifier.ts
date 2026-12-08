// The verifier (Section 6.1, ADR-0008): every commit manifest the builder
// makes is applied to the run's workspace and checked before it can be
// pushed. First what it changes (the TDD gate's rules for its phase), then
// the whole suite in a fresh verifier sandbox (no network, the code
// read-only, results only through /outputs), then what the run shows. A
// refused commit is undone, and the builder gets the reasons as feedback.
import type { Manifest, PhaseRunContext, TddPhase, TddRules, TddTest } from "@greenwright/policy";
import type { TestPlan, TestRunDeps } from "./tests.js";

/** One commit to verify, and what it is judged against. */
export interface VerifyRequest {
  readonly phase: TddPhase;
  readonly manifest: Manifest;
  /** The run's workspace and dependencies, and a new outputs folder for this attempt (it must not exist yet). */
  readonly folders: { readonly workspace: string; readonly dependencies: string; readonly outputs: string };
  readonly plan: TestPlan;
  readonly rules: TddRules;
  readonly context: PhaseRunContext;
}

/** The verifier's verdict. */
export interface Verdict {
  /** Accepted: the commit stays applied to the workspace, ready to push. Refused: it was undone. */
  readonly accepted: boolean;
  readonly problems: readonly string[];
  /** For the builder and the reviewers, whatever the verdict. */
  readonly notes: readonly string[];
  /** Red: the cycle's new failing tests, which green must make pass. */
  readonly failing: readonly string[];
  /** The tests of the run, when there was one with a report: the next phase's "before". */
  readonly tests: readonly TddTest[] | undefined;
  /** For the builder's next attempt: the problems and notes as plain text; empty when there is nothing to say. */
  readonly feedback: string;
}

export async function verifyPhase(deps: TestRunDeps, request: VerifyRequest): Promise<Verdict> {
  return { accepted: false, problems: [], notes: [], failing: [], tests: undefined, feedback: "" };
}
