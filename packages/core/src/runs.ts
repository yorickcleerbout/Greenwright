// Agent runs and their model access (Section 8.4). Every time an agent that
// calls an AI model works on an issue, that is one run: before it, the model
// proxy issues the run its own token, limited to the agents' models and to
// what is left of the issue's budget; after it, the proxy reports what the run
// used and the token is revoked. The orchestrator only knows this interface;
// watch provides one that talks to the model proxy's admin server.
import type { AgentIssue } from "./agents.js";
import type { StoreResult, Usage } from "./store.js";

/** The agents that call a model, by the names the host config gives them models under. */
export type ModelAgent = "intake" | "spec_writer" | "planner" | "builder" | "reviewer";

/** What a run may still spend: what is left of the issue's limits. */
export interface RunBudget {
  readonly maxTokens: number;
  readonly maxCostUsd: number;
}

/** What an agent needs to reach a model during its run, and nothing more. */
export interface RunAccess {
  /** The run's id, unique per run: it names the run in the proxy's log and when it is ended. */
  readonly runId: string;
  /** The run token the sandbox sends instead of an API key; useless once the run has ended. */
  readonly token: string;
  /** Where the sandbox reaches the model proxy. */
  readonly modelUrl: string;
}

/** Opens and closes runs. Both never throw. */
export interface RunBroker {
  /** Issues a run token for `agents`' models, limited to `budget`. */
  begin(issue: AgentIssue, agents: readonly ModelAgent[], budget: RunBudget): Promise<StoreResult<RunAccess>>;
  /** Reads what the run used, and revokes its token. */
  end(access: RunAccess): Promise<StoreResult<Usage>>;
}

/** The limits for one issue, all of its runs together (from the merged limits). */
export interface IssueLimits {
  readonly maxTokens: number;
  readonly maxCostUsd: number;
}
