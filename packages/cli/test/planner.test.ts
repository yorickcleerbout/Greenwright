import { PLAN_SYSTEM } from "@greenwright/agents";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { describe, expect, it } from "vitest";
import { writePlan } from "../src/planner.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const ACCESS = { runId: "acme-shop-7-00000002", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const WORKSPACE = process.platform === "win32" ? "C:\\runs\\7f3a9c\\workspace" : "/srv/runs/7f3a9c/workspace";
const SPEC_MD =
  "# Discount codes\n\n## Acceptance criteria\n\n### AC1\n\n- **Given** a cart of 50.00\n- **When** SAVE10 is applied\n- **Then** the total is 45.00\n";
const PLAN = {
  tests: [{ name: "SAVE10 takes 10% off", criterion: "AC1", failure: "assertion: total equals 45.00 but was 50.00" }],
  estimate: { tokens: 300_000, minutes: 20 },
};

/** The agent loop's output with `text` as the model's final answer. */
const loopOutput = (text: string) =>
  JSON.stringify({ status: 200, turns: 9, body: { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } });

/** A fake runtime whose sandbox prints `stdout`, recording what it was given. */
function fakeRuntime(stdout: string | string[]) {
  const outputs = Array.isArray(stdout) ? [...stdout] : [stdout];
  const calls: { args: readonly string[]; input: string | undefined }[] = [];
  const run: RunProcess = async (_command, args, options) => {
    calls.push({ args, input: options.input });
    const answer: ProcessOutcome = {
      ok: true,
      value: { exitCode: 0, stdout: outputs.length > 1 ? (outputs.shift() ?? "") : (outputs[0] ?? ""), stderr: "", timedOut: false, truncated: false },
    };
    return answer;
  };
  return { deps: { run, runtime: { command: "podman" as const, platform: process.platform }, image: NODE, randomId: () => "00000002" }, calls };
}

describe("writePlan", () => {
  it("runs the planner's loop in its sandbox with SPEC.md, and writes PLAN.md from its answer", async () => {
    const { deps, calls } = fakeRuntime(loopOutput(JSON.stringify(PLAN)));
    const written = await writePlan(deps, WORKSPACE, ACCESS, { markdown: SPEC_MD, criteria: 1 }, "claude-sonnet-5-5");

    expect(calls[0]?.args.join(" ") ?? "").toContain("--name greenwright-planner-00000002");
    const input = JSON.parse(calls[0]?.input ?? "{}") as { request: { model: string; system: string; messages: { content: string }[] }; limits: unknown };
    expect(input.request).toMatchObject({ model: "claude-sonnet-5-5", system: PLAN_SYSTEM });
    expect(input.request.messages[0]?.content.split("\n").at(-1)).toBe(JSON.stringify({ spec: SPEC_MD }));
    expect(input.limits).toEqual({ maxTurns: 25, readBudget: 400_000 });

    expect(written.ok && written.value.turns).toBe(9);
    expect(written.ok && written.value.plan.tests).toEqual(PLAN.tests);
    expect(written.ok && written.value.markdown).toMatch(/^# Plan\n\n## Test list\n/);
  });

  it("says why a plan cannot be used, including one that does not fit the spec", async () => {
    const { deps } = fakeRuntime(loopOutput(JSON.stringify({ ...PLAN, tests: [{ ...PLAN.tests[0], criterion: "AC2" }] })));
    expect(await writePlan(deps, WORKSPACE, ACCESS, { markdown: SPEC_MD, criteria: 1 }, "claude-sonnet-5-5")).toEqual({
      ok: false,
      error: "the planner's answer cannot be used: the plan tests AC2, which the spec does not have (it has AC1 to AC1)",
    });
  });

  it("passes on why the run gave no answer", async () => {
    const { deps } = fakeRuntime(JSON.stringify({ error: "unreachable" }));
    expect(await writePlan(deps, WORKSPACE, ACCESS, { markdown: SPEC_MD, criteria: 1 }, "claude-sonnet-5-5")).toEqual({
      ok: false,
      error: "the planner sandbox could not reach the model proxy",
    });
  });

  it("asks again, with the reason, when the plan cannot be used, instead of failing the run", async () => {
    const { deps, calls } = fakeRuntime([loopOutput(JSON.stringify({ ...PLAN, tests: [] })), loopOutput(JSON.stringify(PLAN))]);
    const written = await writePlan(deps, WORKSPACE, ACCESS, { markdown: SPEC_MD, criteria: 1 }, "claude-haiku-5-5");
    expect(written).toMatchObject({ ok: true, value: { plan: PLAN, turns: 18 } });
    expect(calls).toHaveLength(2);
  });
});
