import { describe, expect, it } from "vitest";
import type { ProcessOutcome, RunProcess } from "@greenwright/sandbox";
import { runEgressTest } from "../src/egress-test.js";

const NODE = `docker.io/library/node@sha256:${"e".repeat(64)}`;
const SOUND = ["registry=allowed", "other-site=refused-403", "metadata=refused-403", "direct=blocked"];

/** A fake rootless Podman; the install sandbox prints `probe`; `failing` makes calls starting with those words fail. */
function fakePodman(probe: readonly string[], failing: readonly string[] = []) {
  const printed: string[] = [];
  const calls: string[] = [];
  const run: RunProcess = async (command, args) => {
    const call = args.join(" ");
    calls.push(call);
    const reply = (exitCode: number, stdout = ""): ProcessOutcome => ({
      ok: true,
      value: { exitCode, stdout, stderr: exitCode === 0 ? "" : "Error: it went wrong\n", timedOut: false, truncated: false },
    });
    if (command !== "podman") return { ok: false, error: `could not start ${command}` };
    if (failing.some((start) => call.startsWith(start))) return reply(125);
    if (args[0] === "info") return reply(0, "true\n");
    if (args[0] === "network") return reply(0, "true false\n");
    if (args[0] === "inspect") return reply(0, "10.89.1.2\n");
    if (args[0] === "run" && args.includes("--rm")) return reply(0, `${probe.join("\n")}\n`);
    if (args[0] === "logs") return reply(0, '{"target":"registry.npmjs.org:443","allowed":false,"reason":"the registry could not be reached"}\n');
    return reply(0);
  };
  return { deps: { print: (line: string) => printed.push(line), run }, printed, calls };
}

describe("runEgressTest", () => {
  it("reports an egress proxy that holds", async () => {
    const podman = fakePodman(SOUND);
    expect(await runEgressTest(podman.deps, NODE)).toBe(0);
    expect(podman.printed.slice(1)).toEqual([
      "✓ The install sandbox reaches registry.npmjs.org through the egress proxy",
      "✓ The install sandbox cannot reach another site through the proxy",
      "✓ The install sandbox cannot reach a cloud metadata address through the proxy",
      "✓ The install sandbox cannot reach the internet without the proxy",
      "The egress proxy holds.",
    ]);
  });

  it("runs the probe in the install profile, with the proxy settings", async () => {
    const podman = fakePodman(SOUND);
    await runEgressTest(podman.deps, NODE);
    const probe = podman.calls.find((call) => call.startsWith("run --rm")) ?? "";
    expect(probe).toContain("--network greenwright-egress");
    expect(probe).toContain("--env HTTPS_PROXY=http://10.89.1.2:3128");
  });

  it.each([
    ["the internet is reachable without the proxy", "direct=open", "cannot reach the internet without the proxy: got direct=open"],
    ["the proxy lets another site through", "other-site=allowed", "cannot reach another site through the proxy: got other-site=allowed"],
    ["the proxy cannot reach the registry", "registry=refused-502", "reaches registry.npmjs.org through the egress proxy: got registry=refused-502"],
  ])("fails when %s", async (_description, line, message) => {
    const key = line.split("=")[0] ?? "";
    const podman = fakePodman(SOUND.map((entry) => (entry.startsWith(`${key}=`) ? line : entry)));
    expect(await runEgressTest(podman.deps, NODE)).toBe(1);
    expect(podman.printed).toContain(`✗ The install sandbox ${message}`);
  });

  it("always removes the proxy afterwards, even when the probe fails", async () => {
    const podman = fakePodman(SOUND, ["run --rm"]);
    expect(await runEgressTest(podman.deps, NODE)).toBe(1);
    expect(podman.calls.at(-1)).toBe("rm --force greenwright-egress-proxy");
  });

  it("starts no probe when the proxy cannot start", async () => {
    const podman = fakePodman(SOUND, ["run --detach"]);
    expect(await runEgressTest(podman.deps, NODE)).toBe(1);
    expect(podman.calls.some((call) => call.startsWith("run --rm"))).toBe(false);
  });
  
  it("shows the proxy's own log when a check fails", async () => {
    const podman = fakePodman(SOUND.map((entry) => (entry.startsWith("registry=") ? "registry=refused-502" : entry)));
    await runEgressTest(podman.deps, NODE);
    expect(podman.printed).toContain(
      '  proxy log: {"target":"registry.npmjs.org:443","allowed":false,"reason":"the registry could not be reached"}',
    );
    expect(podman.calls).toContain("logs --tail 20 greenwright-egress-proxy");
  });
});