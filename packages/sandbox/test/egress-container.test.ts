import { describe, expect, it } from "vitest";
import { egressProxyArgs, egressProxyEnv, startEgressProxy, stopEgressProxy, type ProcessOutcome, type RunProcess } from "../src/index.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const REQUEST = { image: NODE, scripts: "/tmp/greenwright-egress/scripts", allowlist: ["registry.npmjs.org", "pypi.org"] };

/** The value after `flag` in `args`. */
const valueOf = (args: readonly string[], flag: string) => args[args.indexOf(flag) + 1];

/**
 * A fake runtime command line that records each call; `failing` makes the
 * calls starting with those words fail, and `inspect` prints `address`.
 */
function fakeRuntime(failing: readonly string[] = [], address = "10.89.1.2") {
  const calls: string[] = [];
  const run: RunProcess = async (_command, args) => {
    const call = args.join(" ");
    calls.push(call);
    const fails = failing.some((start) => call.startsWith(start));
    const stdout = args[0] === "inspect" ? `${address}\n` : "";
    return {
      ok: true,
      value: { exitCode: fails ? 125 : 0, stdout, stderr: fails ? "Error: it went wrong\n" : "", timedOut: false, truncated: false },
    } satisfies ProcessOutcome;
  };
  return { run, calls };
}

describe("egressProxyArgs", () => {
  it("hardens the proxy like a sandbox, puts it on the egress network, and mounts its scripts read-only", () => {
    const result = egressProxyArgs(REQUEST);
    expect(result.ok).toBe(true);
    const args = result.ok ? result.value : [];
    expect(args.slice(0, 3)).toEqual(["--detach", "--name", "greenwright-egress-proxy"]);
    expect([valueOf(args, "--user"), valueOf(args, "--cap-drop"), valueOf(args, "--security-opt")]).toEqual(["10001:10001", "ALL", "no-new-privileges"]);
    expect(args).toContain("--read-only");
    expect(valueOf(args, "--network")).toBe("greenwright-egress");
    expect(args).not.toContain("--network-alias");
    expect(valueOf(args, "--env")).toBe("GREENWRIGHT_EGRESS_ALLOWLIST=registry.npmjs.org,pypi.org");
    expect(valueOf(args, "--mount")).toBe("type=bind,source=/tmp/greenwright-egress/scripts,target=/proxy,readonly");
    expect(args.slice(-3)).toEqual([NODE, "node", "/proxy/main.mjs"]);
  });

  it.each([
    ["an image without a digest", { image: "node:24" }],
    ["a scripts path with a comma", { scripts: "/tmp/x,readonly=false" }],
    ["an allowlist entry that is not a host name", { allowlist: ["registry.npmjs.org,evil.com"] }],
    ["an empty allowlist", { allowlist: [] }],
  ])("refuses %s", (_description, change) => {
    expect(egressProxyArgs({ ...REQUEST, ...change })).toMatchObject({ ok: false });
  });
});

describe("startEgressProxy", () => {
  it("shares its scripts from Windows through Podman's machine", async () => {
    const { run, calls } = fakeRuntime();
    await startEgressProxy({ command: "podman", platform: "win32" }, run, {
      ...REQUEST,
      scripts: "C:\\Users\\Yoric\\AppData\\Local\\Temp\\greenwright-egress",
    });
    expect(calls.find((call) => call.startsWith("run "))).toContain(
      "type=bind,source=/mnt/c/Users/Yoric/AppData/Local/Temp/greenwright-egress,target=/proxy,readonly",
    );
  });

  it("replaces any earlier proxy, starts it, connects it to the outside, and returns its address", async () => {
    const { run, calls } = fakeRuntime();
    expect(await startEgressProxy({ command: "podman" }, run, REQUEST)).toEqual({ ok: true, value: { address: "10.89.1.2" } });
    expect(calls.map((call) => call.split(" ").slice(0, 3).join(" "))).toEqual([
      "rm --force greenwright-egress-proxy",
      "run --detach --name",
      "network connect podman",
      "inspect --format {{(index",
    ]);
    expect(calls[2]).toBe("network connect podman greenwright-egress-proxy");
    expect(calls[3]).toBe('inspect --format {{(index .NetworkSettings.Networks "greenwright-egress").IPAddress}} greenwright-egress-proxy');
  });

  it("removes a proxy whose address it cannot find", async () => {
    const { run, calls } = fakeRuntime([], "<no value>");
    expect(await startEgressProxy({ command: "podman" }, run, REQUEST)).toMatchObject({ ok: false });
    expect(calls.at(-1)).toBe("rm --force greenwright-egress-proxy");
  });

  it("uses Docker's ordinary network under Docker", async () => {
    const { run, calls } = fakeRuntime();
    await startEgressProxy({ command: "docker" }, run, REQUEST);
    expect(calls).toContain("network connect bridge greenwright-egress-proxy");
  });

  it("removes a proxy it could not connect to the outside", async () => {
    const { run, calls } = fakeRuntime(["network connect"]);
    expect(await startEgressProxy({ command: "podman" }, run, REQUEST)).toEqual({ ok: false, error: expect.stringContaining("it went wrong") });
    expect(calls.at(-1)).toBe("rm --force greenwright-egress-proxy");
  });

  it("stops and removes the proxy", async () => {
    const { run, calls } = fakeRuntime();
    await stopEgressProxy({ command: "podman" }, run);
    expect(calls).toEqual(["rm --force greenwright-egress-proxy"]);
  });

  it("gives the proxy of one watch process its own container, so a second process never replaces it", async () => {
    const { run, calls } = fakeRuntime();
    expect(await startEgressProxy({ command: "podman" }, run, { ...REQUEST, instance: "a1b2c3d4e5" })).toEqual({ ok: true, value: { address: "10.89.1.2" } });
    expect(calls[0]).toBe("rm --force greenwright-egress-proxy-a1b2c3d4e5");
    expect(calls[1]).toMatch(/^run --detach --name greenwright-egress-proxy-a1b2c3d4e5 /);
    expect(calls[2]).toBe("network connect podman greenwright-egress-proxy-a1b2c3d4e5");

    const stopped = fakeRuntime();
    await stopEgressProxy({ command: "podman" }, stopped.run, "a1b2c3d4e5");
    expect(stopped.calls).toEqual(["rm --force greenwright-egress-proxy-a1b2c3d4e5"]);

    const refused = fakeRuntime();
    expect(await startEgressProxy({ command: "podman" }, refused.run, { ...REQUEST, instance: "../x" })).toMatchObject({ ok: false });
    expect(refused.calls).toEqual([]);
  });
});

describe("egressProxyEnv", () => {
  it("points HTTP and HTTPS at the proxy by its address on the egress network", () => {
    expect(egressProxyEnv("10.89.1.2")).toEqual({ HTTPS_PROXY: "http://10.89.1.2:3128", HTTP_PROXY: "http://10.89.1.2:3128" });
  });
});
