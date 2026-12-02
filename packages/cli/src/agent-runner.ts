// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { MessagesRequest } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { RunProcess, Runtime } from "@greenwright/sandbox";

export interface AgentRunDeps {
  readonly run: RunProcess;
  readonly runtime: Runtime;
  readonly image: string;
  readonly randomId?: () => string;
}

export interface AgentSandbox {
  readonly profile: "spec-writer" | "planner";
  readonly workspace: string;
  readonly limits: { readonly maxTurns: number; readonly readBudget: number };
}

export async function runAgent(
  _deps: AgentRunDeps,
  _agent: AgentSandbox,
  _access: RunAccess,
  _request: MessagesRequest,
): Promise<{ readonly ok: true; readonly value: { readonly body: unknown; readonly turns: number } } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not yet" };
}