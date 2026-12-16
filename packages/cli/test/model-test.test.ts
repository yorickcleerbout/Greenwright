import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { renderHostConfig, writeNewHostConfig } from "@greenwright/config";
import { makePrivate } from "@greenwright/platform";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { runModelTest } from "../src/model-test.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const KEY = "sk-ant-test-only-not-a-real-key";
const OPTIONS = { image: NODE, model: "claude-haiku-test", prices: { input: 1, output: 5 } };

/** An empty home for each test; some tests put a host config and a key file in it. */
let home: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-model-test-"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** Writes a host config with Haiku's prices and agents, and a key file, into the test's home. */
async function configuredHome(): Promise<void> {
  const settings = `
models:
  claude-haiku-5-5:
    provider: anthropic
    prices: { input: 0.10, output: 0.50, cache_write: 0.20, cache_read: 0.01 }
    long_context: { above_input_tokens: 100000, input: 0.50, output: 2.50, cache_write: 1, cache_read: 0.05 }
agents:
  intake: { model: claude-haiku-5-5 }
`;
  await writeNewHostConfig("~/.greenwright/config.yml", renderHostConfig({ appId: 123456, privateKeyPath: "~/.greenwright/app.pem" }) + settings, { home });
  await writeFile(join(home, ".greenwright", "anthropic.key"), "sk-ant-from-the-key-file-0123456789\n", { mode: 0o600 });
  const privacy = await makePrivate(join(home, ".greenwright", "anthropic.key"), "file");
  if (!privacy.ok) throw new Error(privacy.message);
}
const SOUND = ["key=absent", "wrong-token=401", "answer=200", "direct=blocked"];

/**
 * A fake rootless Podman whose probe sandbox prints `probe`, and a fake admin
 * server (the injected fetch) that issues a token and reports `usedTokens`.
 */
function fakeWorld(probe: readonly string[], { usedTokens = 27, env = { ANTHROPIC_API_KEY: KEY } as Record<string, string | undefined> } = {}) {
  const printed: string[] = [];
  const calls: string[] = [];
  /** What each call wrote to the runtime's standard input. */
  const inputs: Record<string, string> = {};
  const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } });
  const run: RunProcess = async (command, args, options) => {
    calls.push(args.join(" "));
    if (options.input !== undefined) inputs[args.join(" ")] = options.input;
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
  return { deps: { print: (line: string) => printed.push(line), run, env, fetch: fakeFetch, home }, printed, calls, adminCalls, inputs };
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
    expect(world.calls.slice(-3)).toEqual(["rm --force greenwright-model-proxy", "secret rm greenwright-anthropic-key", "secret rm greenwright-admin-secret"]);
  });

  it("starts nothing without an API key", async () => {
    const world = fakeWorld(SOUND, { env: {} });
    expect(await runModelTest(world.deps, OPTIONS)).toBe(1);
    expect(world.printed).toEqual([expect.stringContaining("set ANTHROPIC_API_KEY")]);
    expect(world.calls).toEqual([]);
  });

  describe("from the host configuration", () => {
    it("takes the key from the key file, and the intake agent's model and prices from the host config", async () => {
      await configuredHome();
      const world = fakeWorld(SOUND, { env: {} });

      expect(await runModelTest(world.deps, { image: NODE })).toBe(0);
      const proxy = world.calls.find((call) => call.startsWith("run --detach")) ?? "";
      expect(world.inputs["secret create greenwright-anthropic-key -"]).toBe("sk-ant-from-the-key-file-0123456789");
      expect(proxy).not.toContain("sk-ant-from-the-key-file");
      expect(proxy).toContain(
        '"claude-haiku-5-5":{"inputPerMillion":0.1,"outputPerMillion":0.5,"cacheWritePerMillion":0.2,"cacheReadPerMillion":0.01,"longContext"',
      );
      expect(world.calls.find((call) => call.startsWith("run --rm"))).toContain("--env GREENWRIGHT_TEST_MODEL=claude-haiku-5-5");
    });

    it("refuses a model the host config has no prices for", async () => {
      await configuredHome();
      const world = fakeWorld(SOUND, { env: {} });

      expect(await runModelTest(world.deps, { image: NODE, model: "claude-opus-test" })).toBe(1);
      expect(world.printed).toEqual(["✗ the host config has no prices for claude-opus-test: add it under models:, or give --input-price and --output-price"]);
      expect(world.calls).toEqual([]);
    });
  });
});
