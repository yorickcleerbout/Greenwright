// The agents: the parts of Greenwright that do the work in each working state
// (Section 5). Here they are an interface, plus stand-ins that return fixed
// answers. Real agents, which call an AI model inside a sandbox, replace the
// stand-ins once the sandbox and proxies exist; the orchestrator does not
// change when they do.
import type { RunAccess } from "./runs.js";
import type { Revision } from "./state-machine.js";

/** The issue an agent works on. More (title, body, comments) arrives with real agents. */
export interface AgentIssue {
  readonly repo: string;
  readonly number: number;
  /**
   * The run's access to a model, when the agent calls one and watch runs the
   * model proxy (Section 8.4). The stand-ins ignore it.
   */
  readonly run?: RunAccess;
  /** For the spec writer after /wright revise: the maintainer's notes, and the spec they are about. */
  readonly revision?: Revision;
  /** Aborted when the work is no longer wanted, because its run was cancelled or the process is stopping: the agent then stops, by throwing. */
  readonly signal?: AbortSignal;
}

/** What intake decided about an issue. */
export type IntakeVerdict = "actionable" | "needs-info" | "declined";

/** What intake decided, with what the author should read: the questions to answer, or why it declined. */
export type IntakeResult =
  | IntakeVerdict
  | { readonly verdict: "actionable" }
  | { readonly verdict: "needs-info"; readonly questions: readonly string[] }
  | { readonly verdict: "declined"; readonly reason: string };

/** What checking the existing tests found. */
export type BaselineResult = { readonly green: true } | { readonly green: false; readonly reason: string };

/** What a real spec agent returns: the text to hash, and whether a maintainer must approve it whatever the limits say. */
export interface SpecAndPlanResult {
  /** SPEC.md followed by PLAN.md: the spec hash is taken over exactly this. */
  readonly text: string;
  readonly forceApproval: boolean;
}

/** What review decided about the pull request. */
export type ReviewVerdict = "passed" | "changes-requested";

/** One method per working state. Each may throw; the orchestrator turns that into a failed run. */
export interface Agents {
  intake(issue: AgentIssue): Promise<IntakeResult>;
  baseline(issue: AgentIssue): Promise<BaselineResult>;
  /** The spec and plan, as text; the orchestrator computes its hash. */
  specAndPlan(issue: AgentIssue): Promise<string | SpecAndPlanResult>;
  /** Builds the approved spec and opens the pull request. */
  build(issue: AgentIssue, specHash: string): Promise<void>;
  review(issue: AgentIssue, specHash: string): Promise<ReviewVerdict>;
}

/**
 * Stand-in agents with fixed answers: every issue is actionable, the tests
 * are green, the spec is a short placeholder, and review passes. `overrides`
 * replaces single agents, which is how tests try other answers.
 */
export function createStubAgents(overrides: Partial<Agents> = {}): Agents {
  return {
    intake: async () => "actionable",
    baseline: async () => ({ green: true }),
    specAndPlan: async (issue) => `Placeholder spec for ${issue.repo}#${issue.number}: no AI agent has written a real one yet.`,
    build: async () => {},
    review: async () => "passed",
    ...overrides,
  };
}
