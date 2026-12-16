// `greenwright sandbox test --image <image@sha256:...>`: starts one real
// sandbox and checks, from inside, that the walls hold: not root, a read-only
// system, workspace and dependencies, results written only to /outputs, no
// programs from /tmp, no network, and working
import { randomBytes } from "node:crypto";
import { chmod, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_LIMITS, describeRuntime, detectRuntime, ensureNetworks, runSandbox, type RunProcess } from "@greenwright/sandbox";

/** What the self-test needs from the outside world. */
export interface SandboxTestDeps {
  readonly print: (line: string) => void;
  readonly run: RunProcess;
}

/**
 * The probe: a POSIX shell script (BusyBox is enough, as in Alpine) that
 * tries what a sandboxed program must not be able to do, and prints one
 * key=value line per attempt.
 */
const PROBE = [
  'echo "uid=$(id -u)"',
  "touch /probe 2>/dev/null && echo root-write=allowed || echo root-write=denied",
  "touch /workspace/probe 2>/dev/null && echo workspace-write=allowed || echo workspace-write=denied",
  "touch /workspace/node_modules/probe 2>/dev/null && echo dependencies-write=allowed || echo dependencies-write=denied",
  "touch /outputs/probe 2>/dev/null && echo outputs-write=allowed || echo outputs-write=denied",
  "printf '#!/bin/sh\\necho ran\\n' > /tmp/probe && chmod +x /tmp/probe && /tmp/probe >/dev/null 2>&1 && echo tmp-exec=allowed || echo tmp-exec=denied",
  "wget -q -T 3 -O /dev/null http://example.com 2>/dev/null && echo network=open || echo network=closed",
  'echo "pids-max=$(cat /sys/fs/cgroup/pids.max 2>/dev/null || echo unknown)"',
  'echo "memory-max=$(cat /sys/fs/cgroup/memory.max 2>/dev/null || echo unknown)"',
].join("\n");

/** What each probe line must say, and how to describe the check. */
const EXPECTED: readonly { key: string; value: string; check: string; hint?: string }[] = [
  { key: "uid", value: "10001", check: "runs as user 10001, not root" },
  { key: "root-write", value: "denied", check: "cannot change its own system files" },
  { key: "workspace-write", value: "denied", check: "cannot change a read-only workspace" },
  { key: "dependencies-write", value: "denied", check: "cannot change the dependencies" },
  // The other mounts are read-only and the system too (above), so "only there" holds.
  {
    key: "outputs-write",
    value: "allowed",
    check: "can write its results to /outputs, and only there",
    hint: "the outputs folder must be writable by the sandbox's user; under Podman, Greenwright maps that user to you (--userns keep-id)",
  },
  { key: "tmp-exec", value: "denied", check: "cannot run programs it writes to /tmp" },
  { key: "network", value: "closed", check: "cannot reach the network" },
  {
    key: "pids-max",
    value: String(DEFAULT_LIMITS.pids),
    check: `is limited to ${DEFAULT_LIMITS.pids} processes`,
    hint: "limits need cgroups v2; on WSL, enable systemd ([boot] systemd=true in /etc/wsl.conf) and restart WSL",
  },
  {
    key: "memory-max",
    value: String(DEFAULT_LIMITS.memoryMb * 1024 * 1024),
    check: `is limited to ${DEFAULT_LIMITS.memoryMb} MB of memory`,
    hint: "limits need cgroups v2; on WSL, enable systemd ([boot] systemd=true in /etc/wsl.conf) and restart WSL",
  },
];

/** The longest the probe may take; it normally needs a few seconds. */
const PROBE_TIMEOUT_MS = 120_000;

/** Runs the self-test with `image`; returns the exit code. */
export async function runSandboxTest(deps: SandboxTestDeps, image: string): Promise<number> {
  const { print, run } = deps;

  const runtime = await detectRuntime(run);
  if (!runtime.ok) {
    print(`✗ ${runtime.error}`);
    return 1;
  }
  print(`✓ Container runtime: ${describeRuntime(runtime.value)}`);

  const networks = await ensureNetworks(runtime.value, run);
  if (!networks.ok) {
    print(`✗ ${networks.error}`);
    return 1;
  }
  print("✓ Internal networks greenwright-model and greenwright-egress are ready");

  // An empty workspace, dependencies and outputs folder for the verifier
  // profile, readable (not writable) by the sandbox's user, removed
  // afterwards. The workspace holds an empty node_modules folder: the
  // dependencies are mounted there, and the runtime cannot create it in a
  // read-only mount.
  const scratch = await mkdtemp(join(tmpdir(), "greenwright-sandbox-test-"));
  try {
    const workspace = join(scratch, "workspace");
    const dependencies = join(scratch, "deps", "node_modules");
    const outputs = join(scratch, "outputs");
    for (const directory of [scratch, workspace, join(workspace, "node_modules"), join(scratch, "deps"), dependencies, outputs]) {
      await mkdir(directory, { recursive: true });
      await chmod(directory, 0o755);
    }

    const outcome = await runSandbox(
      runtime.value,
      {
        profile: "verifier",
        name: `greenwright-selftest-${randomBytes(4).toString("hex")}`,
        image,
        command: ["sh", "-c", PROBE],
        workspace,
        dependencies,
        outputs,
      },
      run,
      { timeoutMs: PROBE_TIMEOUT_MS },
    );
    if (!outcome.ok) {
      print(`✗ ${outcome.error}`);
      return 1;
    }
    if (outcome.value.timedOut || outcome.value.exitCode !== 0) {
      const why = outcome.value.timedOut ? "took too long" : `ended with exit code ${outcome.value.exitCode}`;
      print(`✗ The test container ${why}: ${outcome.value.stderr.trim().split("\n")[0] ?? ""}`);
      return 1;
    }

    const found = new Map(
      outcome.value.stdout
        .split("\n")
        .map((line) => line.trim().split("="))
        .filter((parts): parts is [string, string] => parts.length === 2)
        .map(([key, value]) => [key, value]),
    );
    let failures = 0;
    for (const { key, value, check, hint } of EXPECTED) {
      const actual = found.get(key) ?? "no answer";
      if (actual === value) {
        print(`✓ The sandbox ${check}`);
      } else {
        failures += 1;
        print(`✗ The sandbox ${check}: got ${key}=${actual}${hint === undefined ? "" : ` (${hint})`}`);
      }
    }

    print(failures === 0 ? "The sandbox holds." : `${failures} check(s) failed: do not run agents on this machine until they pass.`);
    return failures === 0 ? 0 : 1;
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}
