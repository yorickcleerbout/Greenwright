// The five agents, each defined by its Markdown file in packages/agents/agents:
// what the agent is told (its fixed instructions, the system prompt) and how
// far it may go (answer length, turns, reading budget) live in one readable
// file instead of in string arrays spread over the code. The request builders
// and the CLI take their prompts and limits from here.
//
// The files are read once, when this module loads, the same way as the agent
// loop's program (agent-loop.ts). They ship with the package, so a file that
// is missing or does not parse is a broken install: loading throws, naming
// the file, and Greenwright never starts an agent with a wrong prompt.
import { readFileSync } from "node:fs";
import { parseAgentFile, type AgentDefinition } from "./agent-file.js";

export const AGENT_NAMES = ["intake", "spec-writer", "planner", "builder", "reviewer"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

function load(name: AgentName): AgentDefinition {
  const text = readFileSync(new URL(`../agents/${name}.md`, import.meta.url), "utf8");
  const parsed = parseAgentFile(text, name);
  if (!parsed.ok) throw new Error(`greenwright's agent definition is broken: ${parsed.error}`);
  return parsed.value;
}

const DEFINITIONS: ReadonlyMap<AgentName, AgentDefinition> = new Map(AGENT_NAMES.map((name) => [name, load(name)]));

/** The agent's definition, from agents/<name>.md. */
export function agentDefinition(name: AgentName): AgentDefinition {
  return DEFINITIONS.get(name)!;
}

/** The turns and reading budget of an agent that runs the agent loop. */
export function agentLimits(name: Exclude<AgentName, "intake">): { readonly maxTurns: number; readonly readBudget: number } {
  const { maxTurns, readBudget } = agentDefinition(name);
  if (maxTurns === undefined || readBudget === undefined)
    throw new Error(`greenwright's agent definition is broken: ${name}.md has no max_turns and read_budget`);
  return { maxTurns, readBudget };
}
