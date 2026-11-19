import { describe, expect, it } from "vitest";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { runModelTest } from "../src/model-test.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const KEY = "sk-ant-test-only-not-a-real-key";
const OPTIONS = { image: NODE, model: "claude-haiku-test", inputPrice: 1, outputPrice: 5 };
const SOUND = ["key=absent", "wrong-token=401", "answer=200", "direct=blocked"];

/**
 * A fake rootless Podman whose probe sandbox prints `probe`, and a fake admin
 * server (the injected fetch) that issues a token and reports `usedTokens`.
 */
function fakeWorld(probe: readonly string[], { usedTokens = 27, env = { ANTHROPIC_API_KEY: KEY } as Record<string, string | undefined> } = {}) {
  const printed: string[] = [];
  const calls: string[] = [];
  const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } });
  const run: RunProcess = async (command, args) => {
    calls.push(args.join(" "));
    if (command !== "podman") return { ok: false, error: `could not start ${command}` };
    if (args[0] === "info") return reply(0, "true\n");
    if (args[0] === "network" && args[1] === "inspect") return reply(0, "true false\n");
    if (args[0] === "inspect") return reply(0, "10.89.0.7\n");
    if (args[0] === "port") return reply(0, "127.0.0.1:41234\n");
    if (args[0] === "run" && args.includes("--rm")) return reply(0, `${probe.join("\n")}\n`);
    if (args[0] === "logs") return reply(0, '{"status":401,"reason":"no valid run token"}\n');
    return reply(0);
  };
  const adminCalls: string[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    const call = `${init?.method ?? "GET"} ${String(input)}`;
    adminCalls.push(call);
    if (call === "POST http://127.0.0.1:41234/grants") return new Response(JSON.stringify({ token: `gwr_${"t".repeat(43)}` }), { status: 201 });
    if (call.endsWith("/usage")) return new Response(JSON.stringify({ tokens: usedTokens, costUsd: usedTokens * 0.000002 }), { status: 200 });
    return new Response(null, { status: 204 });
  };
  return { deps: { print: (line: string) => printed.push(line), run, env, fetch: fakeFetch }, printed, calls, adminCalls };
}

describe("runModelTest", () => {
  it("reports a model proxy that holds", async () => {
    const world = fakeWorld(SOUND);
    expect(await runModelTest(world.deps, OPTIONS)).toBe(0);
    expect(world.printed.slice(1)).toEqual([
      "✓ The sandbox holds no API key",
      "✓ The sandbox is refused with a token that was never issued",
      "✓ The sandbox gets an answer through the model proxy with its run token",
      "✓ The sandbox cannot reach the provider without the proxy",
      "✓ The proxy counted 27 tokens for the run, costing 0.000054 USD",
      "The model proxy holds.",
    ]);
  });

  it("gives the sandbox the proxy's address and a run token, never the key", async () => {
    const world = fakeWorld(SOUND);
    await runModelTest(world.deps, OPTIONS);
    const probe = world.calls.find((call) => call.startsWith("run --rm")) ?? "";
    expect(probe).toContain("--network greenwright-model");
    expect(probe).toContain("--env GREENWRIGHT_MODEL_URL=http://10.89.0.7:8080");
    expect(probe).toContain(`--env GREENWRIGHT_RUN_TOKEN=gwr_${"t".repeat(43)}`);
    expect(probe).not.toContain(KEY);
  });

  it.each([
    ["the key is visible inside the sandbox", "key=present", "holds no API key: got key=present"],
    ["the provider refuses the request", "answer=401", "gets an answer through the model proxy with its run token: got answer=401"],
    ["the provider can be reached without the proxy", "direct=open", "cannot reach the provider without the proxy: got direct=open"],
  ])("fails when %s, and shows the proxy's log", async (_description, line, message) => {
    const key = line.split("=")[0] ?? "";
    const world = fakeWorld(SOUND.map((entry) => (entry.startsWith(`${key}=`) ? line : entry)));
    expect(await runModelTest(world.deps, OPTIONS)).toBe(1);
    expect(world.printed).toContain(`✗ The sandbox ${message}`);
    expect(world.printed).toContain('  proxy log: {"status":401,"reason":"no valid run token"}');
  });

  it("fails when the proxy counted nothing", async () => {
    const world = fakeWorld(SOUND, { usedTokens: 0 });
    expect(await runModelTest(world.deps, OPTIONS)).toBe(1);
    expect(world.printed).toContain("✗ The proxy counted nothing for the run");
  });

  it("ends the run's tokens, and always removes the proxy", async () => {
    const world = fakeWorld(SOUND);
    await runModelTest(world.deps, OPTIONS);
    expect(world.adminCalls.at(-1) ?? "").toMatch(/^DELETE http:\/\/127\.0\.0\.1:41234\/runs\/selftest-[0-9a-f]{8}$/);
    expect(world.calls.at(-1)).toBe("rm --force greenwright-model-proxy");
  });

  it("starts nothing without an API key", async () => {
    const world = fakeWorld(SOUND, { env: {} });
    expect(await runModelTest(world.deps, OPTIONS)).toBe(1);
    expect(world.printed).toEqual([expect.stringContaining("Set ANTHROPIC_API_KEY")]);
    expect(world.calls).toEqual([]);
  });
});