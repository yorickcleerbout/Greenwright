// The orchestrator: takes one tracked issue, and, while it holds the issue's
// lease, lets the agent for the current state do its work and records the
// result as an event in the store. Waiting and finished states are left alone:
// they move only when a person acts (a command) or GitHub changes (a merge).
import { createHash } from "node:crypto";
import type { Agents } from "./agents.js";
import type { IssueEvent, IssueState } from "./state-machine.js";
import type { IssueKey, Store, StoreResult } from "./store.js";

/** How one orchestration step went. */
export type StepOutcome =
  /** An agent worked, and the issue moved from `from` to `to`. */
  | { readonly kind: "moved"; readonly from: IssueState; readonly to: IssueState }
  /** The issue waits for a person or for GitHub, or its run is over: no agent runs. */
  | { readonly kind: "idle"; readonly state: IssueState };

/** What a step needs besides the store and the agents. */
export interface StepOptions {
  /** This process's lease holder name. */
  readonly holder: string;
  /** Whether a spec waits for a maintainer's approval (from the merged limits, Step 6). */
  readonly specApproval: boolean;
}

/** How long a step holds the issue. Long enough for any stub; real agents will renew it. */
const STEP_LEASE_MS = 10 * 60_000;

/**
 * Runs the agent for the issue's current state, if it has one, and records
 * the result.
 *
 * Stub: does nothing.
 */
export async function runStep(_store: Store, _key: IssueKey, _agents: Agents, _options: StepOptions): Promise<StoreResult<StepOutcome>> {
  return { ok: false, error: "not implemented yet" };
}