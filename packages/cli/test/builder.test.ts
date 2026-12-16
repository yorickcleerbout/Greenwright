import { BUILD_SYSTEM, type BuildStep } from "@greenwright/agents";
import { DEFAULT_PROTECTED_PATHS } from "@greenwright/policy";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { describe, expect, it } from "vitest";
import { buildPhase } from "../src/builder.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const ACCESS = { runId: "acme-shop-7-00000003", token: "gwr_test-only-run-token", modelUrl: "http://10.89.0.7:8080" };
const WORKSPACE = process.platform === "win32" ? "C:\\runs\\7f3a9c\\workspace" : "/srv/runs/7f3a9c/workspace";
const POLICY = { issue: 7, protectedPaths: DEFAULT_PROTECTED_PATHS };
const STEP: BuildStep = {
  spec: "# Discount codes\n",
  plan: "# Plan\n",
  cycle: 1,
  test: { name: "SAVE10 takes 10% off", criterion: "AC1", failure: "assertion: total equals 45.00 but was 50.00" },
  phase: "red",
};
const TEST_FILE = { path: "test/discount.test.js", mode: "100644", content: "test('SAVE10', () => expect(total(50, 'SAVE10')).toBe(45));\n" };

/** The agent loop's output: the model's final answer `message`, and the files it changed. */
const loopOutput = (message: string, changes: unknown[]) =>
  JSON.stringify({
    status: 200,
    turns: 11,
    body: { type: "message", role: "assistant", stop_reason: "end_turn", content: [{ type: "text", text: JSON.stringify({ message }) }] },
    changes,
  });

/** A fake runtime whose sandbox prints `stdout`, recording what it was given. */
function fakeRuntime(stdout: string) {
  const calls: { args: readonly string[]; input: string | undefined }[] = [];
  const run: RunProcess = async (_command, args, options) => {
    calls.push({ args, input: options.input });
    const answer: ProcessOutcome = { ok: true, value: { exitCode: 0, stdout, stderr: "", timedOut: false, truncated: false } };
    return answer;
  };
  return { deps: { run, runtime: { command: "podman" as const, platform: process.platform }, image: NODE, randomId: () => "00000003" }, calls };
}

const build = (stdout: string, step: BuildStep = STEP) => {
  const runtime = fakeRuntime(stdout);
  return { runtime, outcome: buildPhase(runtime.deps, WORKSPACE, ACCESS, step, "claude-sonnet-5-5", POLICY) };
};

describe("buildPhase", () => {
  it("runs the builder's loop for the phase, and makes one commit manifest of its answer and its changes", async () => {
    const { runtime, outcome } = build(loopOutput("test(red): SAVE10 takes 10% off", [TEST_FILE]));

    expect(await outcome).toEqual({
      ok: true,
      value: { manifest: { message: "test(red): SAVE10 takes 10% off", files: [TEST_FILE] }, turns: 11 },
    });
    const input = JSON.parse(runtime.calls[0]?.input ?? "{}") as { request: { model: string; system: string }; limits: unknown; tools: unknown };
    expect(runtime.calls[0]?.args.join(" ")).toContain("--name greenwright-builder-00000003");
    expect(input.request).toMatchObject({ model: "claude-sonnet-5-5", system: BUILD_SYSTEM });
    expect(input.limits).toEqual({ maxTurns: 40, readBudget: 500_000 });
    expect(input.tools).toBe("build");
  });

  it("refuses changes the diff policy refuses, and lists every problem for the next attempt", async () => {
    const workflow = { path: ".github/workflows/ci.yml", mode: "100644", content: "on: push\n" };
    const lockfile = { path: "package-lock.json", mode: "100644", content: "{}\n" };
    const { outcome } = build(loopOutput("test(red): SAVE10 takes 10% off", [TEST_FILE, workflow, lockfile]));

    expect(await outcome).toEqual({
      ok: false,
      error: "the builder's changes break the diff policy (2 problems)",
      problems: [".github/workflows/ci.yml is protected (.github/workflows/**)", "package-lock.json is a lockfile: only a dependency install may change it"],
    });
  });

  it("refuses changes that cannot be a commit, whatever the sandbox printed", async () => {
    const { outcome } = build(loopOutput("test(red): SAVE10 takes 10% off", [{ ...TEST_FILE, path: "../outside.js" }]));
    expect(await outcome).toMatchObject({ ok: false, error: expect.stringMatching(/^the builder's changes cannot be committed: files\.0\.path: /) });
  });

  it("refuses an answer that cannot be used, such as an empty message, and gives a message for another phase this phase's prefix", async () => {
    expect(await build(loopOutput("", [TEST_FILE])).outcome).toEqual({
      ok: false,
      error: expect.stringMatching(/^the builder's answer cannot be used: .*at message/),
    });
    expect(await build(loopOutput("feat(green): SAVE10 takes 10% off", [TEST_FILE])).outcome).toMatchObject({
      ok: true,
      value: { manifest: { message: "test(red): SAVE10 takes 10% off" } },
    });
  });

  it("refuses a green phase that changed nothing, and accepts a red phase that found the test already there and a refactor that found nothing to improve", async () => {
    expect(await build(loopOutput("feat(green): SAVE10 takes 10% off", []), { ...STEP, phase: "green" }).outcome).toEqual({
      ok: false,
      error: "the builder changed no files in the green phase",
    });
    expect(await build(loopOutput("test(red): SAVE10 is tested already", [])).outcome).toEqual({ ok: true, value: { manifest: undefined, turns: 11 } });
    expect(await build(loopOutput("refactor: nothing to improve", []), { ...STEP, phase: "refactor" }).outcome).toEqual({
      ok: true,
      value: { manifest: undefined, turns: 11 },
    });
  });

  it("passes on why the run gave no answer", async () => {
    expect(await build(JSON.stringify({ error: "unreachable" })).outcome).toEqual({ ok: false, error: "the builder sandbox could not reach the model proxy" });
  });
});
