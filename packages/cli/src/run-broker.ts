// The run broker that watch uses (Section 8.4): it opens a run by asking the
// model proxy's admin server for a grant, and closes it by reading the run's
// usage and revoking its token. The orchestrator decides when; this decides
// what the grant says.
import { randomBytes } from "node:crypto";
import type { AgentIssue, ModelAgent, RunAccess, RunBroker, RunBudget, StoreResult, Usage } from "@greenwright/core";
import type { AdminClient } from "@greenwright/proxy";

/** What the broker needs. */
export interface ProxyBrokerOptions {
  readonly admin: AdminClient;
  /** Where sandboxes reach the model proxy. */
  readonly modelUrl: string;
  /** The model the host config gives `agent`, for a run on `repo` (or why there is none). */
  readonly modelFor: (agent: ModelAgent, repo: string) => { readonly ok: true; readonly value: string } | { readonly ok: false; readonly error: string };
  /** How long a run's token lives at most: the run's time limit. */
  readonly runTimeoutMs: number;
  /** The clock and the random part of run ids; tests pass fixed ones. */
  readonly now?: () => number;
  readonly randomId?: () => string;
}

/**
 * A broker over the model proxy's admin server.
 *
 * Stub: opens and closes nothing.
 */
export function createProxyBroker(_options: ProxyBrokerOptions): RunBroker {
  return {
    begin: async (_issue: AgentIssue, _agents: readonly ModelAgent[], _budget: RunBudget): Promise<StoreResult<RunAccess>> => ({ ok: false, error: "not implemented yet" }),
    end: async (_access: RunAccess): Promise<StoreResult<Usage>> => ({ ok: false, error: "not implemented yet" }),
  };
}

/** Eight random hexadecimal digits, for run ids. */
export const randomRunPart = (): string => randomBytes(4).toString("hex");