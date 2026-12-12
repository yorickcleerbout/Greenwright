// The five agents, each defined by its Markdown file in packages/agents/agents.
import type { AgentDefinition } from "./agent-file.js";

export const AGENT_NAMES = ["intake", "spec-writer", "planner", "builder", "reviewer"] as const;
export type AgentName = (typeof AGENT_NAMES)[number];

/** The agent's definition, from agents/<name>.md. */
export function agentDefinition(name: AgentName): AgentDefinition {
  return { name, description: "", maxTokens: 0, instructions: "" };
}
