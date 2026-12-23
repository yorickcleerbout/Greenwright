// The agents as the dashboard shows them (ADR-0024): what each file in
// packages/agents/agents says, with the model the host config gives it.
import { AGENT_NAMES, agentDefinition } from "@greenwright/agents";
import type { AgentName, HostConfig } from "@greenwright/config";
import type { AgentView } from "@greenwright/dashboard";

/** Greenwright's agents, in the order they work. */
export function agentViews(config: Pick<HostConfig, "agents" | "models">): AgentView[] {
  return AGENT_NAMES.map((file) => {
    const { name, description, instructions, maxTokens, maxTurns, readBudget } = agentDefinition(file);
    // YAML keys are written with underscores, files with dashes.
    const model = config.agents?.[file.replace("-", "_") as AgentName]?.model;
    const provider = model === undefined ? undefined : config.models?.[model]?.provider;
    return {
      name,
      description,
      instructions,
      maxTokens,
      ...(maxTurns === undefined ? {} : { maxTurns }),
      ...(readBudget === undefined ? {} : { readBudget }),
      ...(model === undefined || provider === undefined ? {} : { model: { name: model, provider } }),
    };
  });
}
