import { describe, expect, it } from "vitest";
import { modelProxyArgs, modelProxyUrl, startModelProxy, stopModelProxy, type ProcessOutcome, type RunProcess } from "../src/index.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const KEY = "sk-ant-test-only-not-a-real-key";
const SECRET = "test-only-admin-secret-0123456789abcdef";
const PRICES = { "claude-sonnet-test": { inputPerMillion: 3, outputPerMillion: 15, cacheWritePerMillion: 3.75, cacheReadPerMillion: 0.3 } };
const REQUEST = { image: NODE, scripts: "/tmp/greenwright-model/scripts", anthropicKey: KEY, adminSecret: SECRET, prices: PRICES };

/** The value after `flag` in `args`. */
const valueOf = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1];

/** A fake runtime command line; `failing` makes calls starting with those words fail. */
function fakeRuntime(failing: readonly string[] = []) {
  const calls: string[] = [];
  const run: RunProcess = async (_command, args) => {
    const call = args.join(" ");
    calls.push(call);
    const fails = failing.some((start) => call.startsWith(start));
    const stdout = args[0] === "inspect" ? "10.89.0.7\n" : args[0] === "port" ? "127.0.0.1:41234\n" : "";
    return {
      ok: true,
      value: { exitCode: fails ? 125 : 0, stdout, stderr: fails ? `Error: failed with ${KEY}\n` : "", timedOut: false, truncated: false },
    } satisfies ProcessOutcome;
  };
  return { run, calls };
}

describe("modelProxyArgs", () => {
  it("hardens the proxy, starts it on the ordinary network, and publishes its admin port to 127.0.0.1 only", () => {
    const result = modelProxyArgs({ command: "podman" }, REQUEST);
    expect(result.ok).toBe(true);
    const args = result.ok ? result.value : [];
    expect([valueOf(args, "--user"), valueOf(args, "--cap-drop")]).toEqual(["10001:10001", "ALL"]);
    expect(args).toContain("--read-only");
    expect(valueOf(args, "--network")).toBe("podman");
    expect(valueOf(args, "--publish")).toBe("127.0.0.1::8081");
    expect(args.filter((_arg, index) => args[index - 1] === "--env").map((env) => env.split("=")[0])).toEqual([
      "GREENWRIGHT_ANTHROPIC_KEY",
      "GREENWRIGHT_ADMIN_SECRET",
      "GREENWRIGHT_MODEL_PRICES",
    ]);
    expect(args.slice(-3)).toEqual([NODE, "node", "/proxy/main.mjs"]);
  });

  it.each([
    ["an image without a digest", { image: "node:24" }],
    ["a key with a line break", { anthropicKey: `${KEY}\nX=1` }],
    ["a short admin secret", { adminSecret: "short" }],
    ["no prices", { prices: {} }],
  ])("refuses %s", (_description, change) => {
    expect(modelProxyArgs({ command: "podman" }, { ...REQUEST, ...change })).toMatchObject({ ok: false });
  });
});

describe("startModelProxy", () => {
    it("shares its scripts from Windows through Podman's machine", async () => {
    const { run, calls } = fakeRuntime();
    await startModelProxy({ command: "podman", platform: "win32" }, run, { ...REQUEST, scripts: "C:\\Users\\Yoric\\AppData\\Local\\Temp\\greenwright-model" });
    expect(calls.find((call) => call.startsWith("run "))).toContain("type=bind,source=/mnt/c/Users/Yoric/AppData/Local/Temp/greenwright-model,target=/proxy,readonly");
  });
  
  it("replaces any earlier proxy, connects it to greenwright-model, and finds both of its endpoints", async () => {
    const { run, calls } = fakeRuntime();
    expect(await startModelProxy({ command: "podman" }, run, REQUEST)).toEqual({
      ok: true,
      value: { address: "10.89.0.7", adminUrl: "http://127.0.0.1:41234" },
    });
    expect(calls.map((call) => call.split(" ").slice(0, 2).join(" "))).toEqual(["rm --force", "run --detach", "network connect", "inspect --format", "port greenwright-model-proxy"]);
    expect(calls[2]).toBe("network connect greenwright-model greenwright-model-proxy");
  });

  it("removes a proxy it could not connect, and never repeats the runtime's message, which may hold the key", async () => {
    const { run, calls } = fakeRuntime(["network connect"]);
    const result = await startModelProxy({ command: "podman" }, run, REQUEST);
    expect(result).toEqual({ ok: false, error: "could not connect the model proxy to greenwright-model" });
    expect(calls.at(-1)).toBe("rm --force greenwright-model-proxy");
  });

  it("stops and removes the proxy", async () => {
    const { run, calls } = fakeRuntime();
    await stopModelProxy({ command: "podman" }, run);
    expect(calls).toEqual(["rm --force greenwright-model-proxy"]);
  });
});

describe("modelProxyUrl", () => {
  it("points a model client at the proxy's address on greenwright-model", () => {
    expect(modelProxyUrl("10.89.0.7")).toBe("http://10.89.0.7:8080");
  });
});