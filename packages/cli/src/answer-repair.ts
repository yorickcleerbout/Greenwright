// Asking again (hardening): a model's answer that its parser refuses, such
// as a plan that misses an acceptance criterion or a field over its limit,
// is sent back once or twice with the reason, instead of failing the run.
// The model gets its own answer back with the refusal in fixed words (a
// parser's reasons are Greenwright's own, never the model's text), and keeps
// its tools; it does not get its earlier exploration, so a correction costs a
// little, not a whole new run.
import type { MessagesRequest } from "@greenwright/agents";
import type { RunAccess } from "@greenwright/core";
import { runAgent, type AgentRequest, type AgentRunDeps, type AgentSandbox } from "./agent-runner.js";

/** How many times a refused answer is sent back before the run fails. */
export const MAX_REPAIRS = 2;

/** Correcting an answer takes fewer turns than writing it. */
const REPAIR_TURNS = 10;

/** What a parser makes of an answer: the value, or Greenwright's own reason for refusing it. */
export type Parsed<T> = { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: string };

/** The blocks of a model's answer that are its answer: text, not its reasoning. */
function answerOf(body: unknown): { type: "text"; text: string }[] {
  const content = (body as { content?: unknown } | null)?.content;
  const blocks = Array.isArray(content) ? content : [];
  const text = blocks.filter((block): block is { type: "text"; text: string } => block?.type === "text" && typeof block.text === "string");
  return text.length === 0 ? [{ type: "text", text: "(no answer)" }] : text.map((block) => ({ type: "text", text: block.text }));
}

/**
 * Runs `agent` with `request` and reads its answer with `parse`. An answer
 * `parse` refuses is sent back, up to MAX_REPAIRS times, with the reason; a
 * run that fails (the sandbox, the proxy, the budget) is not. The error of a
 * refused answer is the parser's last reason, marked `refused`. Never throws.
 */
export async function runUntilUsable<T>(
  deps: AgentRunDeps,
  agent: AgentSandbox,
  access: RunAccess,
  request: MessagesRequest,
  parse: (body: unknown) => Parsed<T>,
): Promise<
  { readonly ok: true; readonly value: { readonly value: T; readonly turns: number } } | { readonly ok: false; readonly error: string; readonly refused?: true }
> {
  let current: AgentRequest = request;
  let sandbox = agent;
  let turns = 0;
  for (let attempt = 0; ; attempt += 1) {
    const ran = await runAgent(deps, sandbox, access, current);
    if (!ran.ok) {
      return ran;
    }
    turns += ran.value.turns;
    const parsed = parse(ran.value.body);
    if (parsed.ok) {
      return { ok: true, value: { value: parsed.value, turns } };
    }
    if (attempt >= MAX_REPAIRS) {
      return { ok: false, error: parsed.error, refused: true };
    }
    current = {
      ...request,
      messages: [
        ...request.messages,
        { role: "assistant", content: answerOf(ran.value.body) },
        {
          role: "user",
          content: `Your answer was refused: ${parsed.error}. Answer again with the whole corrected JSON object and nothing else. You can still read the repository with your tools.`,
        },
      ],
    };
    sandbox = { ...agent, limits: { ...agent.limits, maxTurns: Math.min(agent.limits.maxTurns, REPAIR_TURNS) } };
  }
}
