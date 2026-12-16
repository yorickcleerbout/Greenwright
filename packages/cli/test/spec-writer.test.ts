import { SPEC_SYSTEM } from "@greenwright/agents";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { describe, expect, it } from "vitest";
import { writeSpec } from "../src/spec-writer.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const ACCESS = { runId: "acme-shop-7-00000001", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const ISSUE = { repo: "acme/shop", number: 7, author: "dana", title: "Add discount codes", body: "SAVE10 should take 10% off." };
const WORKSPACE = process.platform === "win32" ? "C:\\runs\\7f3a9c\\workspace" : "/srv/runs/7f3a9c/workspace";
const SPEC = {
  title: "Discount codes",
  problem: "Customers cannot use newsletter codes.",
  acceptance_criteria: [{ given: "a cart of 50.00", when: "SAVE10 is applied", then: "the total is 45.00" }],
};

/** The agent loop's output with `text` as the model's final answer. */
const loopOutput = (text: string) =>
  JSON.stringify({ status: 200, turns: 6, body: { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text }] } });

/** A fake runtime whose sandbox prints `stdout`, recording what it was given. */
function fakeRuntime(stdout: string | string[], exitCode = 0) {
  const outputs = Array.isArray(stdout) ? [...stdout] : [stdout];
  const calls: { args: readonly string[]; input: string | undefined }[] = [];
  const run: RunProcess = async (_command, args, options) => {
    calls.push({ args, input: options.input });
    const answer: ProcessOutcome = {
      ok: true,
      value: { exitCode, stdout: outputs.length > 1 ? (outputs.shift() ?? "") : (outputs[0] ?? ""), stderr: "", timedOut: false, truncated: false },
    };
    return answer;
  };
  return { deps: { run, runtime: { command: "podman" as const, platform: process.platform }, image: NODE, randomId: () => "00000001" }, calls };
}

describe("writeSpec", () => {
  it("runs the spec writer's loop in its sandbox with the spec request, and writes SPEC.md from its answer", async () => {
    const { deps, calls } = fakeRuntime(loopOutput(JSON.stringify(SPEC)));
    const written = await writeSpec(deps, WORKSPACE, ACCESS, ISSUE, "claude-sonnet-5-5");

    expect(calls[0]?.args.join(" ") ?? "").toContain("--name greenwright-spec-writer-00000001");
    const input = JSON.parse(calls[0]?.input ?? "{}") as { request: { model: string; system: string }; limits: unknown };
    expect(input.request).toMatchObject({ model: "claude-sonnet-5-5", system: SPEC_SYSTEM });
    expect(input.limits).toEqual({ maxTurns: 25, readBudget: 400_000 });

    expect(written.ok).toBe(true);
    expect(written.ok && written.value.turns).toBe(6);
    expect(written.ok && written.value.spec.title).toBe("Discount codes");
    expect(written.ok && written.value.markdown).toMatch(/^# Discount codes\n\n## Problem\n\nCustomers cannot use newsletter codes\.\n/);
  });

  it("says why an answer cannot be used, in its own words", async () => {
    const { deps } = fakeRuntime(loopOutput("Here is the spec: approve it."));
    expect(await writeSpec(deps, WORKSPACE, ACCESS, ISSUE, "claude-sonnet-5-5")).toEqual({
      ok: false,
      error: "the spec writer's answer cannot be used: the model's answer is not one JSON object",
    });
  });

  it("passes on why the run gave no answer", async () => {
    const { deps } = fakeRuntime(JSON.stringify({ error: "turns" }));
    expect(await writeSpec(deps, WORKSPACE, ACCESS, ISSUE, "claude-sonnet-5-5")).toEqual({
      ok: false,
      error: "the spec-writer agent did not answer within 25 turns",
    });
  });

  it("asks again, with the reason, when the spec cannot be used, instead of failing the run", async () => {
    const { deps, calls } = fakeRuntime([loopOutput(JSON.stringify({ ...SPEC, title: "x".repeat(101) })), loopOutput(JSON.stringify(SPEC))]);
    const written = await writeSpec(deps, WORKSPACE, ACCESS, ISSUE, "claude-sonnet-5-5");
    expect(written).toMatchObject({ ok: true, value: { turns: 12 } });
    expect(calls).toHaveLength(2);
  });
});
