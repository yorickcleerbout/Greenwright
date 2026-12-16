import { REVIEW_SYSTEM, type ReviewInput } from "@greenwright/agents";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { describe, expect, it } from "vitest";
import { reviewWithLens } from "../src/reviewer.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const ACCESS = { runId: "acme-shop-7-00000006", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const WORKSPACE = process.platform === "win32" ? "C:\\runs\\7f3a9c\\workspace" : "/srv/runs/7f3a9c/workspace";
const INPUT: ReviewInput = {
  spec: "# Discount codes\n",
  plan: "# Plan\n",
  lens: { name: "correctness", focus: ["correctness", "security"] },
  files: [{ path: "src/discount.js", status: "added", patch: "+x" }],
  notes: [],
};
const REVIEW = { verdict: "pass", summary: "Does what the spec asks.", findings: [] };

/** The agent loop's output: the model's final answer `answer`. */
const loopOutput = (answer: unknown) =>
  JSON.stringify({
    status: 200,
    turns: 9,
    body: { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify(answer) }] },
  });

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
  return { deps: { run, runtime: { command: "podman" as const, platform: process.platform }, image: NODE, randomId: () => "00000006" }, calls };
}

describe("reviewWithLens", () => {
  it("runs the reviewer's loop on the code read-only, with the reading tools only, and reads its review", async () => {
    const { deps, calls } = fakeRuntime(loopOutput(REVIEW));
    expect(await reviewWithLens(deps, WORKSPACE, ACCESS, INPUT, "claude-opus-5-5")).toEqual({ ok: true, value: { review: REVIEW, turns: 9 } });

    const args = calls[0]?.args ?? [];
    expect(args.join(" ")).toContain("--name greenwright-reviewer-00000006");
    expect(args.filter((_arg, index) => args[index - 1] === "--mount")).toHaveLength(1);
    const input = JSON.parse(calls[0]?.input ?? "{}") as { request: { model: string; system: string }; limits: unknown; tools?: unknown };
    expect(input.request).toMatchObject({ model: "claude-opus-5-5", system: REVIEW_SYSTEM });
    expect(input.limits).toEqual({ maxTurns: 30, readBudget: 400_000 });
    expect(input.tools).toBeUndefined();
  });

  it("refuses an answer that cannot be used, saying whose", async () => {
    const { deps } = fakeRuntime(loopOutput({ ...REVIEW, verdict: "changes-requested" }));
    expect(await reviewWithLens(deps, WORKSPACE, ACCESS, INPUT, "claude-opus-5-5")).toEqual({
      ok: false,
      error: "the correctness reviewer's answer cannot be used: the review's verdict is \"changes-requested\", but none of its findings is blocking",
    });
  });

  it("asks again, with the reason, when the review cannot be used, instead of failing the run", async () => {
    const { deps, calls } = fakeRuntime([loopOutput({ ...REVIEW, verdict: "changes-requested" }), loopOutput(REVIEW)]);
    expect(await reviewWithLens(deps, WORKSPACE, ACCESS, INPUT, "claude-opus-5-5")).toEqual({ ok: true, value: { review: REVIEW, turns: 18 } });
    expect(calls).toHaveLength(2);
  });
});
