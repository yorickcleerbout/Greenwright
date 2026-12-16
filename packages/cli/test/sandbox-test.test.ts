import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { hostPathFrom, type ProcessOutcome, type RunProcess } from "@greenwright/sandbox";
import { runSandboxTest } from "../src/sandbox-test.js";

const IMAGE = `docker.io/library/alpine@sha256:${"d".repeat(64)}`;

/** How the runtime is described on this system: Podman runs in a virtual machine on macOS and Windows. */
const RUNTIME = process.platform === "darwin" || process.platform === "win32" ? "rootless podman in a virtual machine" : "rootless podman";

/** What a sound sandbox prints for the probe. */
const SOUND = [
  "uid=10001",
  "root-write=denied",
  "workspace-write=denied",
  "dependencies-write=denied",
  "outputs-write=allowed",
  "tmp-exec=denied",
  "network=closed",
  "pids-max=512",
  "memory-max=2147483648",
];

/** A fake rootless Podman whose test container prints `probe` (one line each). */
function fakePodman(probe: readonly string[], { exitCode = 0 } = {}) {
  const printed: string[] = [];
  const mounts: string[] = [];
  const reply = (code: number, stdout = ""): ProcessOutcome => ({ ok: true, value: { exitCode: code, stdout, stderr: "", timedOut: false, truncated: false } });
  const run: RunProcess = async (command, args) => {
    if (command !== "podman") return { ok: false, error: `could not start ${command}` };
    if (args[0] === "info") return reply(0, "true\n");
    if (args[0] === "network") return reply(0, "true false\n");
    if (args[0] === "run") {
      mounts.push(...args.filter((_arg, index) => args[index - 1] === "--mount"));
      return reply(exitCode, `${probe.join("\n")}\n`);
    }
    return reply(0);
  };
  return { deps: { print: (line: string) => printed.push(line), run }, printed, mounts };
}

describe("runSandboxTest", () => {
  it("reports a sandbox that holds", async () => {
    const podman = fakePodman(SOUND);
    expect(await runSandboxTest(podman.deps, IMAGE)).toBe(0);
    expect(podman.printed).toEqual([
      `✓ Container runtime: ${RUNTIME}`,
      "✓ Internal networks greenwright-model and greenwright-egress are ready",
      "✓ The sandbox runs as user 10001, not root",
      "✓ The sandbox cannot change its own system files",
      "✓ The sandbox cannot change a read-only workspace",
      "✓ The sandbox cannot change the dependencies",
      "✓ The sandbox can write its results to /outputs, and only there",
      "✓ The sandbox cannot run programs it writes to /tmp",
      "✓ The sandbox cannot reach the network",
      "✓ The sandbox is limited to 512 processes",
      "✓ The sandbox is limited to 2048 MB of memory",
      "The sandbox holds.",
    ]);
  });

  it("fails, and says which wall does not hold", async () => {
    const podman = fakePodman(SOUND.map((line) => (line === "network=closed" ? "network=open" : line)));
    expect(await runSandboxTest(podman.deps, IMAGE)).toBe(1);
    expect(podman.printed).toContain("✗ The sandbox cannot reach the network: got network=open");
    expect(podman.printed.at(-1)).toBe("1 check(s) failed: do not run agents on this machine until they pass.");
  });

  it("explains limits that are not enforced", async () => {
    const podman = fakePodman(SOUND.map((line) => (line.startsWith("pids-max") ? "pids-max=unknown" : line)));
    expect(await runSandboxTest(podman.deps, IMAGE)).toBe(1);
    expect(podman.printed.find((line) => line.includes("pids-max=unknown"))).toContain("systemd=true");
  });

  it("removes its scratch directories afterwards", async () => {
    const podman = fakePodman(SOUND);
    await runSandboxTest(podman.deps, IMAGE);
    // The paths as the runtime sees them, turned back into host paths (on Windows, from /mnt/c/...).
    const sources = podman.mounts.map((mount) => hostPathFrom(/source=([^,]+)/.exec(mount)?.[1] ?? "", process.platform));
    expect(sources).toHaveLength(3);
    expect(sources.filter((source) => existsSync(source))).toEqual([]);
  });

  it("refuses an image that is not pinned by digest, before starting anything", async () => {
    const podman = fakePodman(SOUND);
    expect(await runSandboxTest(podman.deps, IMAGE.replace(/@sha256:.*/, ":latest"))).toBe(1);
    expect(podman.printed.at(-1)).toContain("not an image pinned by digest");
    expect(podman.mounts).toEqual([]);
  });
});
