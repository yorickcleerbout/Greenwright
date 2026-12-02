// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { Plan } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { AgentRunDeps } from "./agent-runner.js";

export interface WrittenPlan {
  readonly plan: Plan;
  readonly markdown: string;
  readonly turns: number;
}

export async function writePlan(
  _deps: AgentRunDeps,
  _workspace: string,
  _access: RunAccess,
  _spec: { readonly markdown: string; readonly criteria: number },
  _model: string,
): Promise<{ readonly ok: true; readonly value: WrittenPlan } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not yet" };
}