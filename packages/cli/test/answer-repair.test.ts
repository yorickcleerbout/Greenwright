import type { MessagesRequest } from "@greenwright/agents";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { describe, expect, it } from "vitest";
import { MAX_REPAIRS, runUntilUsable } from "../src/answer-repair.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const ACCESS = { runId: "acme-shop-7-00000008", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const WORKSPACE = process.platform === "win32" ? "C:\\runs\\7f3a9c\\workspace" : "/srv/runs/7f3a9c/workspace";
const AGENT = { profile: "planner" as const, workspace: WORKSPACE, limits: { maxTurns: 25, readBudget: 400_000 } };
const REQUEST: MessagesRequest = { model: "claude-haiku-5-5", max_tokens: 8000, system: "Plan.", messages: [{ role: "user", content: "The spec." }] };

/** The agent loop's output for a model that answers `text` after `turns` turns. */
const answers = (text: string, turns = 6) =>
  JSON.stringify({
    status: 200,
    turns,
    body: {
      type: "message",
      role: "assistant",
      stop_reason: "end_turn",
      content: [
        { type: "thinking", thinking: "hmm" },
        { type: "text", text },
      ],
    },
  });

/** A fake runtime whose sandbox prints each of `outputs` in turn, recording what it was given. */
function fakeRuntime(outputs: string[]) {
  const inputs: { request: { messages: unknown[] }; limits: { maxTurns: number } }[] = [];
  const run: RunProcess = async (_command, _args, options) => {
    inputs.push(JSON.parse(options.input ?? "{}"));
    const answer: ProcessOutcome = { ok: true, value: { exitCode: 0, stdout: outputs.shift() ?? "", stderr: "", timedOut: false, truncated: false } };
    return answer;
  };
  return { deps: { run, runtime: { command: "podman" as const, platform: process.platform }, image: NODE, randomId: () => "00000008" }, inputs };
}

/** A parser that takes "good" and refuses anything else, as a plan parser refuses a plan without AC8. */
const parse = (body: unknown) => {
  const text = (body as { content: { type: string; text?: string }[] }).content.find((block) => block.type === "text")?.text;
  return text === "good" ? { ok: true as const, value: "plan" } : { ok: false as const, error: "the plan has no test for AC8" };
};

describe("runUntilUsable", () => {
  it("sends a refused answer back with Greenwright's reason, and takes the corrected one", async () => {
    const { deps, inputs } = fakeRuntime([answers("bad"), answers("good", 2)]);
    expect(await runUntilUsable(deps, AGENT, ACCESS, REQUEST, parse)).toEqual({ ok: true, value: { value: "plan", turns: 8 } });

    expect(MAX_REPAIRS).toBe(2);
    expect(inputs[1]?.request.messages).toEqual([
      { role: "user", content: "The spec." },
      // Its earlier answer, without its reasoning, and the reason in fixed words.
      { role: "assistant", content: [{ type: "text", text: "bad" }] },
      {
        role: "user",
        content:
          "Your answer was refused: the plan has no test for AC8. Answer again with the whole corrected JSON object and nothing else. You can still read the repository with your tools.",
      },
    ]);
    // Correcting an answer takes fewer turns than writing it.
    expect(inputs[1]?.limits.maxTurns).toBe(10);
  });

  it("fails with the last reason once the answer is still refused after the repairs", async () => {
    const { deps, inputs } = fakeRuntime([answers("bad"), answers("bad"), answers("bad")]);
    expect(await runUntilUsable(deps, AGENT, ACCESS, REQUEST, parse)).toEqual({ ok: false, error: "the plan has no test for AC8", refused: true });
    expect(inputs).toHaveLength(1 + MAX_REPAIRS);
  });

  it("does not ask again when the run itself failed: that is not the model's answer", async () => {
    const { deps, inputs } = fakeRuntime([JSON.stringify({ error: "unreachable" })]);
    expect(await runUntilUsable(deps, AGENT, ACCESS, REQUEST, parse)).toEqual({ ok: false, error: "the planner sandbox could not reach the model proxy" });
    expect(inputs).toHaveLength(1);
  });
});
