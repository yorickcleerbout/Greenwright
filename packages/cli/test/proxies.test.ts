import { existsSync } from "node:fs";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { hostPathFrom } from "@greenwright/sandbox";
import { describe, expect, it } from "vitest";
import { proxyInstance, startProxies } from "../src/proxies.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const KEY = "sk-ant-test-only-not-a-real-key-0123456789";
const PRICES = { "claude-haiku-5-5": { inputPerMillion: 0.1, outputPerMillion: 0.5, cacheWritePerMillion: 0.2, cacheReadPerMillion: 0.01 } };
const REQUEST = { image: NODE, anthropicKey: KEY, prices: PRICES };

/**
 * A fake rootless Podman that starts whatever it is asked to, and a fake
 * admin server that answers after `adminDownFor` failed attempts (never, if
 * Infinity). `failRun` makes starting the named container fail.
 */
function fakeWorld(options: { adminDownFor?: number; failRun?: string; rootless?: boolean } = {}) {
  const calls: string[] = [];
  const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode, stdout, stderr: "", timedOut: false, truncated: false } });
  /** What each call wrote to the runtime's standard input. */
  const inputs: Record<string, string> = {};
  const run: RunProcess = async (command, args, processOptions) => {
    calls.push(args.join(" "));
    if (processOptions.input !== undefined) inputs[args.join(" ")] = processOptions.input;
    if (command !== "podman") return { ok: false, error: `could not start ${command}` };
    if (args[0] === "info") return reply(0, options.rootless === false ? "false\n" : "true\n");
    if (args[0] === "network" && args[1] === "inspect") return reply(0, "true false\n");
    if (args[0] === "inspect") return reply(0, "10.89.0.7\n");
    if (args[0] === "port") return reply(0, "127.0.0.1:41234\n");
    if (args[0] === "run" && options.failRun !== undefined && args.includes(options.failRun)) return reply(125);
    return reply(0);
  };
  let attempts = 0;
  const admin: string[] = [];
  const fakeFetch: typeof fetch = async (input, init) => {
    admin.push(`${init?.method ?? "GET"} ${String(input)}`);
    attempts += 1;
    if (attempts <= (options.adminDownFor ?? 0)) throw new TypeError("fetch failed");
    return new Response(null, { status: 204 });
  };
  const deps = { run, fetch: fakeFetch, wait: async () => {} };
  /** The host folders mounted into the proxies, as the host sees them. */
  const mounted = () =>
    calls
      .filter((call) => call.startsWith("run "))
      .flatMap((call) => [...call.matchAll(/source=([^,]+)/g)].map((match) => hostPathFrom(match[1] ?? "", process.platform)));
  return { deps, calls, admin, mounted, inputs };
}

describe("startProxies", () => {
  it("starts the egress proxy and the model proxy, and waits until the admin server answers", async () => {
    const world = fakeWorld({ adminDownFor: 2 });
    const started = await startProxies(world.deps, REQUEST);

    expect(started).toMatchObject({ ok: true, value: { modelUrl: "http://10.89.0.7:8080", egressEnv: { HTTPS_PROXY: "http://10.89.0.7:3128" } } });
    expect(world.calls.filter((call) => call.startsWith("run "))).toEqual([
      expect.stringContaining("--name greenwright-egress-proxy"),
      expect.stringContaining("--name greenwright-model-proxy"),
    ]);
    expect(world.admin).toHaveLength(3);
    if (started.ok) await started.value.stop();
  });

  it("names the proxies after the repository the watch process serves, so two processes never replace each other's", async () => {
    const instance = proxyInstance({ owner: "acme", name: "shop" });
    expect(instance).toMatch(/^[a-z0-9]{10}$/);
    // The same repository, written in any case, is one instance; another repository is another.
    expect(proxyInstance({ owner: "Acme", name: "Shop" })).toBe(instance);
    expect(proxyInstance({ owner: "acme", name: "blog" })).not.toBe(instance);

    const world = fakeWorld();
    const started = await startProxies(world.deps, { ...REQUEST, instance });
    expect(world.calls.filter((call) => call.startsWith("run "))).toEqual([
      expect.stringContaining(`--name greenwright-egress-proxy-${instance} `),
      expect.stringContaining(`--name greenwright-model-proxy-${instance} `),
    ]);
    if (started.ok) await started.value.stop();
    expect(world.calls.filter((call) => call.startsWith("rm --force")).slice(-2)).toEqual([
      `rm --force greenwright-model-proxy-${instance}`,
      `rm --force greenwright-egress-proxy-${instance}`,
    ]);
  });

  it("gives the API key to the model proxy only", async () => {
    const world = fakeWorld();
    const started = await startProxies(world.deps, REQUEST);

    // As a Podman secret, written on the runtime's standard input: never in an argument.
    expect(world.inputs["secret create greenwright-anthropic-key -"]).toBe(KEY);
    expect(world.calls.join("\n")).not.toContain(KEY);
    if (started.ok) await started.value.stop();
  });

  it("removes both proxies and their scripts when stopped, once", async () => {
    const world = fakeWorld();
    const started = await startProxies(world.deps, REQUEST);
    expect(started.ok).toBe(true);
    if (!started.ok) return;
    const folders = world.mounted();
    expect(folders).toHaveLength(2);

    await started.value.stop();
    await started.value.stop();
    expect(world.calls.filter((call) => call.startsWith("rm --force")).slice(-2)).toEqual([
      "rm --force greenwright-model-proxy",
      "rm --force greenwright-egress-proxy",
    ]);
    expect(world.calls.filter((call) => call.startsWith("secret rm")).slice(-2)).toEqual([
      "secret rm greenwright-anthropic-key",
      "secret rm greenwright-admin-secret",
    ]);
    // Once before starting (a leftover from a crash), once when stopped; stopping again removes nothing.
    expect(world.calls.filter((call) => call === "rm --force greenwright-model-proxy")).toHaveLength(2);
    expect(folders.filter((folder) => existsSync(folder))).toEqual([]);
  });

  it("removes the egress proxy and the scripts when the model proxy cannot start", async () => {
    const world = fakeWorld({ failRun: "greenwright-model-proxy" });

    expect(await startProxies(world.deps, REQUEST)).toEqual({ ok: false, error: "could not start the model proxy" });
    expect(world.calls.at(-1)).toBe("rm --force greenwright-egress-proxy");
    expect(world.mounted().filter((folder) => existsSync(folder))).toEqual([]);
  });

  it("removes both proxies when the admin server never answers", async () => {
    const world = fakeWorld({ adminDownFor: Number.POSITIVE_INFINITY });

    expect(await startProxies(world.deps, REQUEST)).toEqual({ ok: false, error: "the model proxy's admin server did not answer" });
    expect(world.calls.slice(-4)).toEqual([
      "rm --force greenwright-model-proxy",
      "secret rm greenwright-anthropic-key",
      "secret rm greenwright-admin-secret",
      "rm --force greenwright-egress-proxy",
    ]);
  });

  it("starts nothing without a runtime it may use", async () => {
    const world = fakeWorld({ rootless: false });

    expect(await startProxies(world.deps, REQUEST)).toMatchObject({ ok: false, error: expect.stringContaining("runs as root") });
    expect(world.calls.some((call) => call.startsWith("run "))).toBe(false);
  });
});
