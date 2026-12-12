// An agent's definition as a Markdown file (packages/agents/agents/<name>.md):
// a short frontmatter with what the code needs to know about the agent (its
// name, what it is for, how long its answers and its runs may be), then its
// fixed instructions, which become the system prompt as written. Pure: no
// I/O, never throws.

/** One agent, as its file defines it. */
export interface AgentDefinition {
  readonly name: string;
  readonly description: string;
  /** The most tokens of one model turn. */
  readonly maxTokens: number;
  /** For agents that run the agent loop: how many turns, and how many characters of reading. */
  readonly maxTurns?: number;
  readonly readBudget?: number;
  /** The fixed instructions: the system prompt, exactly as the file has it. */
  readonly instructions: string;
}

export function parseAgentFile(text: string, name: string): { readonly ok: true; readonly value: AgentDefinition } | { readonly ok: false; readonly error: string } {
  return { ok: false, error: "not implemented" };
}
