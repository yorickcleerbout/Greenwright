// Stub (ADR-0011): the declarations the tests need, nothing behind them yet.
import type { IntakeIssue, Spec } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { AgentRunDeps } from "./agent-runner.js";

export interface WrittenSpec {
  readonly spec: Spec;
  readonly markdown: string;
  readonly turns: number;
}

export async function writeSpec(
  _deps: AgentRunDeps,
  _workspace: string,
  _access: RunAccess,
  _issue: IntakeIssue,
  _model: string,
): Promise<{ readonly ok: true; readonly value: WrittenSpec } | { readonly ok: false; readonly error: string }> {
  return { ok: false, error: "not yet" };
}