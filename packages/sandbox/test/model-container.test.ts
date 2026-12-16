import { readFile, stat } from "node:fs/promises";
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
function fakeRuntime(failing: readonly string[] = [], onRun?: (args: readonly string[]) => Promise<void>) {
  const calls: string[] = [];
  const inputs: Record<string, string> = {};
  const run: RunProcess = async (_command, args, options) => {
    const call = args.join(" ");
    calls.push(call);
    if (options.input !== undefined) inputs[call] = options.input;
    if (args[0] === "run") await onRun?.(args);
    const fails = failing.some((start) => call.startsWith(start));
    const stdout = args[0] === "inspect" ? "10.89.0.7\n" : args[0] === "port" ? "127.0.0.1:41234\n" : "";
    return {
      ok: true,
      value: { exitCode: fails ? 125 : 0, stdout, stderr: fails ? `Error: failed with ${KEY}\n` : "", timedOut: false, truncated: false },
    } satisfies ProcessOutcome;
  };
  return { run, calls, inputs };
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
    // The key and the admin secret are Podman secrets, given to the proxy as its environment:
    // never in the arguments, where ps and podman inspect would show them.
    expect(args.filter((_arg, index) => args[index - 1] === "--env").map((env) => env.split("=")[0])).toEqual(["GREENWRIGHT_MODEL_PRICES"]);
    expect(args.filter((_arg, index) => args[index - 1] === "--secret")).toEqual([
      "greenwright-anthropic-key,type=env,target=GREENWRIGHT_ANTHROPIC_KEY",
      "greenwright-admin-secret,type=env,target=GREENWRIGHT_ADMIN_SECRET",
    ]);
    expect(args.join(" ")).not.toContain(KEY);
    expect(args.join(" ")).not.toContain(SECRET);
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
    expect(calls.find((call) => call.startsWith("run "))).toContain(
      "type=bind,source=/mnt/c/Users/Yoric/AppData/Local/Temp/greenwright-model,target=/proxy,readonly",
    );
  });

  it("replaces any earlier proxy and its secrets, connects it to greenwright-model, and finds both of its endpoints", async () => {
    const { run, calls, inputs } = fakeRuntime();
    expect(await startModelProxy({ command: "podman" }, run, REQUEST)).toEqual({
      ok: true,
      value: { address: "10.89.0.7", adminUrl: "http://127.0.0.1:41234" },
    });
    expect(calls).toEqual([
      "rm --force greenwright-model-proxy",
      "secret rm greenwright-anthropic-key",
      "secret create greenwright-anthropic-key -",
      "secret rm greenwright-admin-secret",
      "secret create greenwright-admin-secret -",
      expect.stringMatching(/^run --detach /),
      "network connect greenwright-model greenwright-model-proxy",
      expect.stringMatching(/^inspect --format /),
      "port greenwright-model-proxy 8081/tcp",
    ]);
    // The values go to the runtime on its standard input only.
    expect(inputs).toEqual({ "secret create greenwright-anthropic-key -": KEY, "secret create greenwright-admin-secret -": SECRET });
  });

  it("removes a proxy it could not connect, and never repeats the runtime's message, which may hold the key", async () => {
    const { run, calls } = fakeRuntime(["network connect"]);
    const result = await startModelProxy({ command: "podman" }, run, REQUEST);
    expect(result).toEqual({ ok: false, error: "could not connect the model proxy to greenwright-model" });
    expect(calls.slice(-3)).toEqual(["rm --force greenwright-model-proxy", "secret rm greenwright-anthropic-key", "secret rm greenwright-admin-secret"]);
  });

  it("stops and removes the proxy, and its secrets", async () => {
    const { run, calls } = fakeRuntime();
    await stopModelProxy({ command: "podman" }, run);
    expect(calls).toEqual(["rm --force greenwright-model-proxy", "secret rm greenwright-anthropic-key", "secret rm greenwright-admin-secret"]);
  });

  it("gives the proxy of one watch process its own container and secrets, so a second process never replaces them", async () => {
    const { run, calls } = fakeRuntime();
    expect(await startModelProxy({ command: "podman" }, run, { ...REQUEST, instance: "a1b2c3d4e5" })).toMatchObject({ ok: true });
    expect(calls).toEqual([
      "rm --force greenwright-model-proxy-a1b2c3d4e5",
      "secret rm greenwright-anthropic-key-a1b2c3d4e5",
      "secret create greenwright-anthropic-key-a1b2c3d4e5 -",
      "secret rm greenwright-admin-secret-a1b2c3d4e5",
      "secret create greenwright-admin-secret-a1b2c3d4e5 -",
      expect.stringMatching(
        /^run --detach --name greenwright-model-proxy-a1b2c3d4e5 .*--secret greenwright-anthropic-key-a1b2c3d4e5,type=env,target=GREENWRIGHT_ANTHROPIC_KEY /,
      ),
      "network connect greenwright-model greenwright-model-proxy-a1b2c3d4e5",
      expect.stringMatching(/ greenwright-model-proxy-a1b2c3d4e5$/),
      "port greenwright-model-proxy-a1b2c3d4e5 8081/tcp",
    ]);

    const stopped = fakeRuntime();
    await stopModelProxy({ command: "podman" }, stopped.run, "a1b2c3d4e5");
    expect(stopped.calls).toEqual([
      "rm --force greenwright-model-proxy-a1b2c3d4e5",
      "secret rm greenwright-anthropic-key-a1b2c3d4e5",
      "secret rm greenwright-admin-secret-a1b2c3d4e5",
    ]);

    // A name that could reach another container, or none, is refused before anything runs.
    for (const instance of ["", "../x", "A1B2", "a".repeat(17), "a b"]) {
      const refused = fakeRuntime();
      expect(await startModelProxy({ command: "podman" }, refused.run, { ...REQUEST, instance })).toMatchObject({ ok: false });
      expect(refused.calls).toEqual([]);
    }
  });

  it("with Docker, which has secrets only in swarm mode, gives them in a private env file that exists only while the proxy starts", async () => {
    let seen: { mode: number; text: string; path: string } | undefined;
    const { run, calls } = fakeRuntime([], async (args) => {
      if (!args.includes("--env-file")) return;
      const path = valueOf(args, "--env-file") ?? "";
      seen = { mode: (await stat(path)).mode & 0o777, text: await readFile(path, "utf8"), path };
    });
    expect(await startModelProxy({ command: "docker" }, run, REQUEST)).toMatchObject({ ok: true });
    expect(seen).toBeDefined();
    expect(seen?.text).toBe(`GREENWRIGHT_ANTHROPIC_KEY=${KEY}\nGREENWRIGHT_ADMIN_SECRET=${SECRET}\n`);
    if (process.platform !== "win32") expect(seen?.mode).toBe(0o600);
    if (seen !== undefined) await expect(stat(seen.path)).rejects.toThrow();
    expect(calls.join("\n")).not.toContain(KEY);
  });
});

describe("modelProxyUrl", () => {
  it("points a model client at the proxy's address on greenwright-model", () => {
    expect(modelProxyUrl("10.89.0.7")).toBe("http://10.89.0.7:8080");
  });
});
