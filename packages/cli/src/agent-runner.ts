// An agent's run (Section 5): the agent loop runs inside the agent's sandbox,
// which can reach the model proxy and nothing else, and sees the code
// read-only at /workspace. The loop asks the model, runs the tools it asks
// for, and asks again until it answers. The builder also gets the writing
// tools, whose changes stay in the loop's memory and come back with the
// final message (ADR-0018). The loop's code, the run token, the request
// and the limits reach the sandbox on stdin only, never as arguments or
// environment, which `podman inspect` would show. The host reads the final
// message back; what it must say is checked by the agent that asked.
import { randomBytes } from "node:crypto";
import { describeModelFailure } from "./model-failure.js";
import { AGENT_LOOP_BOOT, agentLoopInput, type MessagesRequest } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import { runSandbox, type RunProcess, type Runtime } from "@greenwright/sandbox";
import { agentStep, type OutputLine } from "./stage-output.js";

/** What an agent's run needs: the runtime, and the pinned Node.js image the sandbox runs on. */
export interface AgentRunDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  readonly image: string;
  /** The random part of the sandbox's name; tests pass a fixed one. */
  readonly randomId?: () => string;
  /** Told what the sandbox does while it runs: each line, cleaned. */
  readonly onOutput?: (line: OutputLine) => void;
}

/** Which sandbox the loop runs in, the code it reads, and how far it may go. */
export interface AgentSandbox {
  /** The profiles of the agents that read the code and ask a model (Section 8.3). */
  readonly profile: "spec-writer" | "planner" | "builder" | "reviewer";
  /** Absolute host path of the checkout, mounted read-only at /workspace. */
  readonly workspace: string;
  /** How often the model may be asked, and how many characters the tools may hand back. */
  readonly limits: { readonly maxTurns: number; readonly readBudget: number };
}

/** The model's final message, how many turns it took, and for the builder the files it changed (unchecked). */
export type AgentOutcome =
  | { readonly ok: true; readonly value: { readonly body: unknown; readonly turns: number; readonly changes?: unknown } }
  | { readonly ok: false; readonly error: string };

/** A run of up to 50 turns of a few minutes each: the sandbox gets 30 minutes before it is stopped. */
export const AGENT_TIMEOUT_MS = 30 * 60_000;

/** The most steps of one run that are told: far more than its turns need. */
const MAX_STEPS = 1_000;

/** Tells `tell` the steps the loop reports on stderr. What comes from a sandbox is read as data, cleaned, and never without end. */
function stepTeller(tell: (line: OutputLine) => void): (line: string, stream: "stdout" | "stderr") => void {
  let told = 0;
  return (line, stream) => {
    if (stream !== "stderr" || told >= MAX_STEPS) return;
    const step = agentStep(line);
    if (step === undefined) return;
    told += 1;
    tell(step);
  };
}

/**
 * Runs the agent loop with `request` in `agent`'s sandbox. Errors are
 * Greenwright's own words: nothing the sandbox or the model printed is
 * repeated. Never throws.
 */
/** A request to start the loop with: an agent's request, or one that carries on a conversation (answer-repair.ts). */
export type AgentRequest = Omit<MessagesRequest, "messages"> & {
  readonly messages: readonly { readonly role: "user" | "assistant"; readonly content: unknown }[];
};

export async function runAgent(deps: AgentRunDeps, agent: AgentSandbox, access: RunAccess, request: AgentRequest): Promise<AgentOutcome> {
  const randomId = deps.randomId ?? (() => randomBytes(4).toString("hex"));
  const outcome = await runSandbox(
    deps.runtime,
    {
      profile: agent.profile,
      name: `greenwright-${agent.profile}-${randomId()}`,
      image: deps.image,
      // A short boot program: the loop's code follows on stdin (agentLoopInput).
      command: ["node", "--input-type=module", "-e", AGENT_LOOP_BOOT],
      env: { GREENWRIGHT_MODEL_URL: access.modelUrl },
      workspace: agent.workspace,
      // The writing tools follow from the profile, never from anything the model says.
      input: agentLoopInput({ token: access.token, request, limits: agent.limits, ...(agent.profile === "builder" ? { tools: "build" } : {}) }),
    },
    deps.run,
    { timeoutMs: AGENT_TIMEOUT_MS, ...(deps.onOutput === undefined ? {} : { onLine: stepTeller(deps.onOutput) }) },
  );
  const sandbox = `the ${agent.profile} sandbox`;
  if (!outcome.ok) {
    return { ok: false, error: outcome.error };
  }
  if (outcome.value.timedOut) {
    return { ok: false, error: `${sandbox} took too long` };
  }
  if (outcome.value.exitCode !== 0) {
    return { ok: false, error: `${sandbox} ended with exit code ${outcome.value.exitCode}` };
  }

  let output: unknown;
  try {
    output = JSON.parse(outcome.value.stdout.trim());
  } catch {
    return { ok: false, error: `${sandbox} printed something unexpected` };
  }
  if (typeof output !== "object" || output === null) {
    return { ok: false, error: `${sandbox} printed something unexpected` };
  }
  const printed = output as Record<string, unknown>;
  switch (printed.error) {
    case undefined:
      break;
    case "unreachable":
      return { ok: false, error: `${sandbox} could not reach the model proxy` };
    case "turns":
      return { ok: false, error: `the ${agent.profile} agent did not answer within ${agent.limits.maxTurns} turns` };
    case "input":
      return { ok: false, error: `${sandbox} could not read its input` };
    default:
      return { ok: false, error: `${sandbox} printed something unexpected` };
  }
  if (typeof printed.status !== "number") {
    return { ok: false, error: `${sandbox} printed something unexpected` };
  }
  if (printed.status !== 200) {
    return { ok: false, error: describeModelFailure(printed.status, printed.body) };
  }
  if (typeof printed.turns !== "number" || !("body" in printed)) {
    return { ok: false, error: `${sandbox} printed something unexpected` };
  }
  if (agent.profile === "builder") {
    // Checked by the builder's caller, strictly, as a commit manifest.
    if (!Array.isArray(printed.changes)) {
      return { ok: false, error: `${sandbox} printed something unexpected` };
    }
    return { ok: true, value: { body: printed.body, turns: printed.turns, changes: printed.changes } };
  }
  return { ok: true, value: { body: printed.body, turns: printed.turns } };
}
