import { readdirSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  AGENT_NAMES,
  agentDefinition,
  BUILD_MAX_TOKENS,
  BUILD_SYSTEM,
  INTAKE_MAX_TOKENS,
  INTAKE_SYSTEM,
  PLAN_MAX_TOKENS,
  PLAN_SYSTEM,
  REVIEW_MAX_TOKENS,
  REVIEW_SYSTEM,
  SPEC_MAX_TOKENS,
  SPEC_SYSTEM,
} from "../src/index.js";

describe("the agents' Markdown files", () => {
  it("are one file per agent, and nothing else", () => {
    const files = readdirSync(new URL("../agents/", import.meta.url)).sort();
    expect(files).toEqual(AGENT_NAMES.map((name) => `${name}.md`).sort());
  });

  it.each([
    ["intake", INTAKE_SYSTEM, INTAKE_MAX_TOKENS],
    ["spec-writer", SPEC_SYSTEM, SPEC_MAX_TOKENS],
    ["planner", PLAN_SYSTEM, PLAN_MAX_TOKENS],
    ["builder", BUILD_SYSTEM, BUILD_MAX_TOKENS],
    ["reviewer", REVIEW_SYSTEM, REVIEW_MAX_TOKENS],
  ] as const)("give the %s its system prompt and its answer length", (name, system, maxTokens) => {
    const agent = agentDefinition(name);
    expect(agent.name).toBe(name);
    expect(agent.description).not.toBe("");
    expect(agent.instructions).toBe(system);
    expect(agent.maxTokens).toBe(maxTokens);
  });

  it.each([
    ["intake", undefined, undefined],
    ["spec-writer", 25, 400_000],
    ["planner", 25, 400_000],
    ["builder", 40, 500_000],
    ["reviewer", 30, 400_000],
  ] as const)("give the %s its turns and reading budget, or none when it runs no loop", (name, maxTurns, readBudget) => {
    const agent = agentDefinition(name);
    expect(agent.maxTurns).toBe(maxTurns);
    expect(agent.readBudget).toBe(readBudget);
  });
});
