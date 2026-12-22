// The orchestrator: takes one tracked issue, and, while it holds the issue's
// lease, lets the agent for the current state do its work and records the
// result as an event in the store. Waiting and finished states are left alone:
// they move only when a person acts (a command) or GitHub changes (a merge).
import { createHash } from "node:crypto";
import type { AgentIssue, Agents } from "./agents.js";
import type { IssueLimits, ModelAgent, RunBroker } from "./runs.js";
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
  /** Aborted when the agent must stop: the issue's run is cancelled, or this process is stopping. */
  readonly signal?: AbortSignal;
  /**
   * Told each state an agent is about to work in, and awaited before it
   * does: to show it on GitHub, where a step can take an hour. One that
   * fails holds nothing up.
   */
  readonly onWorking?: (state: IssueState) => Promise<unknown>;
}

/**
 * The agents whose run calls a model, per working state, by the names the
 * host config gives them models under. Baseline runs the repository's own
 * tests, so it calls no model.
 */
const MODEL_AGENTS: Partial<Record<IssueState["kind"], readonly ModelAgent[]>> = {
  intake: ["intake"],
  "spec-and-plan": ["spec_writer", "planner"],
  build: ["builder"],
  review: ["reviewer"],
};

/**
 * How long a step holds the issue without renewing. The step renews it every
 * third of that while its agent works (a build can take hours), so the lease
 * only runs out when this process stops: then another can take the issue
 * after at most ten minutes.
 */
const STEP_LEASE_MS = 10 * 60_000;
const RENEW_EVERY_MS = STEP_LEASE_MS / 3;

/** The states an agent works in. */
const AGENT_STATES: ReadonlySet<IssueState["kind"]> = new Set(["intake", "baseline", "spec-and-plan", "build", "review"]);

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
  // The heartbeat: renewing fails only once the lease is no longer ours,
  // which a running step cannot change, so its answer is not needed here.
  const heartbeat = setInterval(() => store.renew(key, options.holder, STEP_LEASE_MS), RENEW_EVERY_MS);
  // It never keeps the process alive by itself.
  heartbeat.unref?.();
  try {
    const stored = store.get(key);
    if (!stored.ok) {
      return stored;
    }
    if (stored.value === undefined) {
      return { ok: false, error: `${key.repo}#${key.number} is not tracked` };
    }
    const from = stored.value.state;
    if (options.signal?.aborted === true) {
      // The process is stopping: no other agent starts.
      return { ok: true, value: { kind: "idle", state: from } };
    }
    // A spec being revised carries the maintainer's notes to the spec writer.
    const issue = {
      repo: stored.value.repo,
      number: stored.value.number,
      ...(from.kind === "spec-and-plan" && from.revision !== undefined ? { revision: from.revision } : {}),
      ...(options.signal === undefined ? {} : { signal: options.signal }),
    };
    const modelAgents = MODEL_AGENTS[from.kind];

    // Without model access, or in a state whose agent calls no model, the
    // agent simply works.
    if (options.runs === undefined || modelAgents === undefined) {
      return record(store, key, from, await work(from, issue, agents, options));
    }

    // A run: its budget is what is left of the issue's limits, all runs
    // together. Once that is spent, no run is opened at all.
    const { broker, limits } = options.runs;
    const used = stored.value.usage;
    const budget = { maxTokens: limits.maxTokens - used.tokens, maxCostUsd: limits.maxCostUsd - used.costUsd };
    let event: IssueEvent | undefined;
    if (budget.maxTokens <= 0 || budget.maxCostUsd <= 0) {
      event = {
        type: "run.failed",
        reason: `the budget for this issue is spent: ${used.tokens} of ${limits.maxTokens} tokens, $${used.costUsd.toFixed(2)} of $${limits.maxCostUsd.toFixed(2)}`,
      };
    } else {
      const access = await broker.begin(issue, modelAgents, budget);
      if (!access.ok) {
        event = { type: "run.failed", reason: `could not open a run with the model proxy: ${access.error}` };
      } else {
        event = await work(from, { ...issue, run: access.value }, agents, options);
        // Always closed, whatever the agent did: the token is revoked, and
        // what the run used counts, a failed run's too. A run that cannot be
        // closed fails, because what it used is unknown (its token still
        // expires on its own).
        const ended = await broker.end(access.value);
        if (!ended.ok) {
          event = { type: "run.failed", reason: `could not close the run with the model proxy: ${ended.error}` };
        } else {
          const counted = store.addUsage(key, ended.value);
          if (!counted.ok) {
            return counted;
          }
        }
      }
    }
    return record(store, key, from, event);
  } finally {
    clearInterval(heartbeat);
    store.release(key, options.holder);
  }
}

/**
 * Records what an agent's work came to, if anything. A run cancelled
 * meanwhile stays so: what the agent made of it counts for nothing any more.
 */
function record(store: Store, key: IssueKey, from: IssueState, event: IssueEvent | undefined): StoreResult<StepOutcome> {
  const now = store.get(key);
  if (now.ok && now.value?.state.kind === "cancelled") {
    return { ok: true, value: { kind: "idle", state: now.value.state } };
  }
  if (event === undefined) {
    return { ok: true, value: { kind: "idle", state: from } };
  }
  const applied = store.apply(key, event);
  return applied.ok ? { ok: true, value: { kind: "moved", from, to: applied.value.state } } : applied;
}

/**
 * The event that the agent for `state` produces, or undefined if no agent
 * works in that state or it was stopped. An agent that throws produces run.failed: the state
 * machine remembers where, and /wright retry resumes there.
 */
async function work(state: IssueState, issue: AgentIssue, agents: Agents, options: StepOptions): Promise<IssueEvent | undefined> {
  try {
    switch (state.kind) {
      case "intake": {
        const result = await agents.intake(issue);
        // The stand-ins answer with a verdict alone; a real intake also
        // says what the author should read.
        if (typeof result === "string") {
          return { type: `intake.${result}` as const };
        }
        switch (result.verdict) {
          case "actionable":
            return { type: "intake.actionable" };
          case "needs-info":
            return { type: "intake.needs-info", questions: result.questions };
          case "declined":
            return { type: "intake.declined", reason: result.reason };
        }
        return assertNever(result);
      }
      case "baseline": {
        const result = await agents.baseline(issue);
        return result.green ? { type: "baseline.green" } : { type: "baseline.red", reason: result.reason };
      }
      case "spec-and-plan": {
        // The stand-ins answer with text alone; a real spec agent can also
        // force the gate on, whatever the limits say: for a test framework
        // to bootstrap, or an issue author without write access (ADR-0005).
        const spec = await agents.specAndPlan(issue);
        const { text, forceApproval } = typeof spec === "string" ? { text: spec, forceApproval: false } : spec;
        return { type: "spec.ready", specHash: hashOf(text), needsApproval: options.specApproval || forceApproval };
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
    if (options.signal?.aborted === true) {
      // Stopped, not failed: the issue stays where it is, and the next start does this step again.
      return undefined;
    }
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
export async function runUntilIdle(store: Store, key: IssueKey, agents: Agents, options: StepOptions): Promise<StoreResult<RunOutcome>> {
  const moves: { from: IssueState; to: IssueState }[] = [];
  for (let step = 0; step < MAX_STEPS; step += 1) {
    // Before the step takes the issue's lease: whoever is told may need it.
    const next = store.get(key);
    if (next.ok && next.value !== undefined && AGENT_STATES.has(next.value.state.kind) && options.signal?.aborted !== true) {
      await options.onWorking?.(next.value.state).catch(() => {});
    }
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
