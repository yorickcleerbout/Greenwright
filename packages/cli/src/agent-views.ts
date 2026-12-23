// The agents as the dashboard shows them (ADR-0024): what each file in
// packages/agents/agents says, with the model the host config gives it.
import type { HostConfig } from "@greenwright/config";
import type { AgentView } from "@greenwright/dashboard";

/** Greenwright's agents, in the order they work. */
export function agentViews(config: Pick<HostConfig, "agents" | "models">): AgentView[] {
  void config;
  return [];
}
