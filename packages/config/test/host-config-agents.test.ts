import { describe, expect, it } from "vitest";
import { agentModel, parseHostConfig, renderHostConfig, type HostConfig } from "../src/index.js";

const BASE = renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" });
const MODELS = `models:
  claude-haiku-5-5:
    provider: anthropic
    prices: { input: 0.10, output: 0.50, cache_write: 0.20, cache_read: 0.01 }
  gpt-test:
    provider: openai
    prices: { input: 1, output: 2, cache_write: 1, cache_read: 0.1 }
`;

/** Parses the first host config plus `extra`, or fails the test. */
function configWith(extra: string): HostConfig {
  const parsed = parseHostConfig(`${BASE}\n${extra}`);
  expect(parsed.ok ? [] : parsed.errors).toEqual([]);
  if (!parsed.ok) throw new Error("unreachable: checked just above");
  return parsed.value;
}

describe("the agents section of the host config", () => {
  it("names a model per agent", () => {
    const config = configWith(`${MODELS}agents:\n  intake: { model: claude-haiku-5-5 }\n  builder: { model: gpt-test }\n`);
    expect(config).toMatchObject({ agents: { intake: { model: "claude-haiku-5-5" }, builder: { model: "gpt-test" } } });
  });

  it.each([
    ["a model that is not in the models section", `${MODELS}agents:\n  intake: { model: claude-opus-test }\n`, "agents.intake.model"],
    ["an agent that does not exist", `${MODELS}agents:\n  deployer: { model: claude-haiku-5-5 }\n`, "deployer"],
    ["an agent setting other than its model", `${MODELS}agents:\n  intake: { model: claude-haiku-5-5, budget: 100 }\n`, "budget"],
  ])("refuses %s", (_description, extra, where) => {
    const parsed = parseHostConfig(`${BASE}\n${extra}`);
    expect(parsed.ok).toBe(false);
    expect(parsed.ok ? "" : parsed.errors.map((error) => `${error.path} ${error.message}`).join("\n")).toContain(where);
  });
});

describe("agentModel", () => {
  const config = () => configWith(`${MODELS}agents:\n  intake: { model: claude-haiku-5-5 }\n  builder: { model: gpt-test }\n`);

  it("gives the agent's model and its provider", () => {
    expect(agentModel(config(), "intake", ["anthropic"])).toEqual({ ok: true, value: { model: "claude-haiku-5-5", provider: "anthropic" } });
  });

  it("refuses a model whose provider the repository does not allow", () => {
    expect(agentModel(config(), "builder", ["anthropic"])).toMatchObject({
      ok: false,
      errors: [{ path: "agents.builder.model", message: expect.stringContaining("served by openai, which this repository does not allow") }],
    });
  });

  it("says when an agent has no model", () => {
    expect(agentModel(config(), "reviewer", ["anthropic"])).toMatchObject({
      ok: false,
      errors: [{ path: "agents.reviewer.model", message: "no model is configured for the reviewer agent" }],
    });
  });
});
