// The orchestrator: takes one tracked issue, and, while it holds the issue's
// lease, lets the agent for the current state do its work and records the
// result as an event in the store. Waiting and finished states are left alone:
// they move only when a person acts (a command) or GitHub changes (a merge).
import { createHash } from "node:crypto";
import type { Agents } from "./agents.js";
import type { IssueLimits, RunBroker } from "./runs.js";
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
  /**
   * Model access for agent runs, through the model proxy, and the issue's
   * limits that every run's budget comes from. Without it, agents run with no
   * model access (the stand-ins need none).
   */
  readonly runs?: { readonly broker: RunBroker; readonly limits: IssueLimits };
}

/** How long a step holds the issue. Long enough for any stub; real agents will renew it. */
const STEP_LEASE_MS = 10 * 60_000;

/**
 * Runs the agent for the issue's current state, if it has one, and records
 * the result. Holds the issue's lease from reading the state to recording the
 * result, so no other process works on it meanwhile. Never throws.
 */
export async function runStep(store: Store, key: IssueKey, agents: Agents, options: StepOptions): Promise<StoreResult<StepOutcome>> {
  const lease = store.acquire(key, options.holder, STEP_LEASE_MS);
  if (!lease.ok) {
    return lease;
  }
  try {
    const stored = store.get(key);
    if (!stored.ok) {
      return stored;
    }
    if (stored.value === undefined) {
      return { ok: false, error: `${key.repo}#${key.number} is not tracked` };
    }
    const from = stored.value.state;
    const event = await work(from, { repo: stored.value.repo, number: stored.value.number }, agents, options);
    if (event === undefined) {
      return { ok: true, value: { kind: "idle", state: from } };
    }
    const applied = store.apply(key, event);
    return applied.ok ? { ok: true, value: { kind: "moved", from, to: applied.value.state } } : applied;
  } finally {
    store.release(key, options.holder);
  }
}

/**
 * The event that the agent for `state` produces, or undefined if no agent
 * works in that state. An agent that throws produces run.failed: the state
 * machine remembers where, and /wright retry resumes there.
 */
async function work(
  state: IssueState,
  issue: { readonly repo: string; readonly number: number },
  agents: Agents,
  options: StepOptions,
): Promise<IssueEvent | undefined> {
 try {
    switch (state.kind) {
        case "intake": {
            const verdict = await agents.intake(issue);
            return { type: `intake.${verdict}` as const };
        }
        case "baseline": {
            const result = await agents.baseline(issue);
            return result.green ? { type: "baseline.green" } : { type: "baseline.red", reason: result.reason };
        }
        case "spec-and-plan": {
            const spec = await agents.specAndPlan(issue);
            return { type: "spec.ready", specHash: hashOf(spec), needsApproval: options.specApproval };
        }
        case "build":
            await agents.build(issue, state.specHash);
            return { type: "pr.opened" };
        case "review": {
            const verdict = await agents.review(issue, state.specHash);
            return verdict === "passed" ? { type: "review.passed" } : { type: "review.changes-requested" };
        }
        case "needs-info":
        case "declined":
        case "blocked":
        case "awaiting-spec-approval":
        case "awaiting-pr-approval":
        case "merged":
        case "failed":
        case "cancelled":
        return undefined;
        default:
        return assertNever(state);
    }
  } catch (error) {
    return { type: "run.failed", reason: `the ${state.kind} agent failed: ${error instanceof Error ? error.message : String(error)}` };
  }
}

/** The spec's hash: SHA-256 of its text, in hexadecimal. Approvals name this hash (ADR-0005). */
function hashOf(spec: string): string {
  return createHash("sha256").update(spec, "utf8").digest("hex");
}

function assertNever(value: never): never {
  throw new Error(`unexpected state ${JSON.stringify(value)}`);
}

/** Where a run of steps ended, and the moves on the way. */
export interface RunOutcome {
  readonly moves: readonly { readonly from: IssueState; readonly to: IssueState }[];
  readonly state: IssueState;
}

/**
 * The most steps in one go. A run through every working state takes five;
 * review sending work back to build repeats two. The limit stops a loop that
 * would otherwise never end (say, review and build disagreeing for ever).
 */
const MAX_STEPS = 20;

/**
 * Runs steps until the issue waits for a person, its run is over, or
 * something fails. Never throws.
 */
export async function runUntilIdle(
  store: Store,
  key: IssueKey,
  agents: Agents,
  options: StepOptions,
): Promise<StoreResult<RunOutcome>> {
  const moves: { from: IssueState; to: IssueState }[] = [];
  for (let step = 0; step < MAX_STEPS; step += 1) {
    const outcome = await runStep(store, key, agents, options);
    if (!outcome.ok) {
      return outcome;
    }
    if (outcome.value.kind === "idle") {
      return { ok: true, value: { moves, state: outcome.value.state } };
    }
    moves.push({ from: outcome.value.from, to: outcome.value.to });
  }
  return { ok: false, error: `${key.repo}#${key.number} did not settle after ${MAX_STEPS} steps` };
}