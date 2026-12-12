// Asking again (hardening): a model's answer that its parser refuses, such
// as a plan that misses an acceptance criterion or a field over its limit,
// is sent back once or twice with the reason, instead of failing the run.
import type { MessagesRequest } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import type { AgentRunDeps, AgentSandbox } from "./agent-runner.js";

/** How many times a refused answer is sent back before the run fails. */
export const MAX_REPAIRS = 0;

/** What a parser makes of an answer: the value, or Greenwright's own reason for refusing it. */
export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

export async function runUntilUsable<T>(
  deps: AgentRunDeps,
  agent: AgentSandbox,
  access: RunAccess,
  request: MessagesRequest,
  parse: (body: unknown) => Parsed<T>,
): Promise<{ readonly ok: true; readonly value: { readonly value: T; readonly turns: number } } | { readonly ok: false; readonly error: string; readonly refused?: true }> {
  return { ok: false, error: "not implemented" };
}
