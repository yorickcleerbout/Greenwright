import { agentDefinition } from "@greenwright/agents";
import { describe, expect, it } from "vitest";
import { agentViews } from "../src/agent-views.js";

describe("agentViews", () => {
  it("gives every agent in the order they work, with its instructions as its file has them, and its model", () => {
    const views = agentViews({
      models: { "claude-sonnet-5-6": { provider: "anthropic", prices: { input: 3, output: 15, cache_write: 3.75, cache_read: 0.3 } } },
      agents: { spec_writer: { model: "claude-sonnet-5-6" }, intake: { model: "claude-sonnet-5-6" } },
    });
    expect(views.map(({ name, model }) => [name, model?.name, model?.provider])).toEqual([
      ["intake", "claude-sonnet-5-6", "anthropic"],
      ["spec-writer", "claude-sonnet-5-6", "anthropic"],
      ["planner", undefined, undefined],
      ["builder", undefined, undefined],
      ["reviewer", undefined, undefined],
    ]);
    const { name, description, instructions, maxTokens, maxTurns, readBudget } = agentDefinition("builder");
    expect(views[3]).toEqual({ name, description, instructions, maxTokens, maxTurns, readBudget });
    // It asks one question, and reads nothing.
    expect(views[0]).not.toHaveProperty("maxTurns");
  });

  it("gives the agents before any has a model", () => {
    expect(agentViews({}).map(({ model }) => model)).toEqual(Array.from({ length: 5 }, () => undefined));
  });
});
