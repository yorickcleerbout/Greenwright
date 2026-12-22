import { describe, expect, it } from "vitest";
import { runSandbox, stoppable, type ProcessOutcome, type RunProcess, type SandboxRequest } from "../src/index.js";

const PODMAN = { command: "podman" } as const;
const REQUEST: SandboxRequest = {
  profile: "verifier",
  name: "greenwright-verify-1",
  image: `ghcr.io/greenwright/node@sha256:${"c".repeat(64)}`,
  command: ["npm", "test"],
  workspace: "/srv/ws",
  dependencies: "/srv/deps",
  outputs: "/srv/out",
};

/** A fake runtime: `run` answers with `outcome`, everything else succeeds. Records every call. */
function fakeRuntime(outcome: ProcessOutcome) {
  const calls: { args: readonly string[]; timeoutMs: number; input?: string | undefined }[] = [];
  const run: RunProcess = async (_command, args, options) => {
    calls.push({ args, timeoutMs: options.timeoutMs, input: options.input });
    return args[0] === "run" ? outcome : { ok: true, value: { exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false } };
  };
  return { run, calls };
}

const finished = (exitCode: number, timedOut = false): ProcessOutcome => ({
  ok: true,
  value: { exitCode: timedOut ? null : exitCode, stdout: "tests ran", stderr: "", timedOut, truncated: false },
});

describe("runSandbox", () => {
  it.each([
    ["Podman", { command: "podman" as const }, true],
    ["Docker, which has no such mapping", { command: "docker" as const }, false],
  ])("maps the sandbox's user to the host's user under %s: %s", async (_name, runtime, mapped) => {
    const { run, calls } = fakeRuntime(finished(0));
    await runSandbox(runtime, REQUEST, run, { timeoutMs: 600_000 });
    expect(calls[0]?.args.join(" ").includes("--userns keep-id:uid=10001,gid=10001")).toBe(mapped);
  });

  it("hands the container its input on stdin, never as an argument", async () => {
    const { run, calls } = fakeRuntime(finished(0));
    await runSandbox(PODMAN, { ...REQUEST, input: '{"token":"gwr_secret-run-token"}' }, run, { timeoutMs: 600_000 });
    expect(calls[0]?.input).toBe('{"token":"gwr_secret-run-token"}');
    expect(calls[0]?.args.join(" ")).not.toContain("gwr_secret-run-token");
  });

  it("passes on what the container prints while it runs", async () => {
    const lines: string[] = [];
    const run: RunProcess = async (_command, args, options) => {
      if (args[0] === "run") options.onLine?.("1 passing", "stdout");
      return finished(0);
    };
    await runSandbox(PODMAN, REQUEST, run, { timeoutMs: 600_000, onLine: (line, stream) => lines.push(`${stream}: ${line}`) });
    expect(lines).toEqual(["stdout: 1 passing"]);
  });

  it("shares a Windows checkout through Podman's machine, under /mnt", async () => {
    const { run, calls } = fakeRuntime(finished(0));
    const windows = {
      ...REQUEST,
      workspace: "C:\\Users\\Yoric\\runs\\7f3a9c\\workspace",
      dependencies: "C:\\Users\\Yoric\\runs\\7f3a9c\\deps\\node_modules",
      outputs: "C:\\Users\\Yoric\\runs\\7f3a9c\\outputs",
    };

    await runSandbox({ command: "podman", platform: "win32" }, windows, run, { timeoutMs: 600_000 });
    const args = calls[0]?.args ?? [];
    expect(args.filter((_arg, index) => args[index - 1] === "--mount")).toEqual([
      "type=bind,source=/mnt/c/Users/Yoric/runs/7f3a9c/workspace,target=/workspace,readonly",
      "type=bind,source=/mnt/c/Users/Yoric/runs/7f3a9c/deps/node_modules,target=/workspace/node_modules,readonly",
      "type=bind,source=/mnt/c/Users/Yoric/runs/7f3a9c/outputs,target=/outputs",
    ]);
  });

  it("refuses a folder the machine cannot see, before starting anything", async () => {
    const { run, calls } = fakeRuntime(finished(0));
    const share = { ...REQUEST, workspace: "\\\\fileserver\\share\\repo" };

    expect(await runSandbox({ command: "podman", platform: "win32" }, share, run, { timeoutMs: 600_000 })).toMatchObject({
      ok: false,
      error: expect.stringContaining("not on a drive"),
    });
    expect(calls).toEqual([]);
  });
  it("runs the hardened container with the time limit, and returns what it printed", async () => {
    const { run, calls } = fakeRuntime(finished(0));

    expect(await runSandbox(PODMAN, REQUEST, run, { timeoutMs: 600_000 })).toEqual(finished(0));
    expect(calls).toHaveLength(1);
    expect(calls[0]?.args.slice(0, 4)).toEqual(["run", "--rm", "--name", "greenwright-verify-1"]);
    expect(calls[0]?.args).toContain("--read-only");
    expect(calls[0]?.timeoutMs).toBe(600_000);
  });

  it("returns a failing command's exit code like any other result", async () => {
    const { run } = fakeRuntime(finished(1));
    expect(await runSandbox(PODMAN, REQUEST, run, { timeoutMs: 600_000 })).toMatchObject({ ok: true, value: { exitCode: 1 } });
  });

  it("removes the container by name when the time limit runs out", async () => {
    const { run, calls } = fakeRuntime(finished(0, true));

    expect(await runSandbox(PODMAN, REQUEST, run, { timeoutMs: 1000 })).toMatchObject({ ok: true, value: { timedOut: true } });
    expect(calls.map((call) => call.args.join(" "))).toEqual([expect.stringMatching(/^run /), "rm --force greenwright-verify-1"]);
  });

  it("removes the container when its work is stopped: killing the runtime's command does not end it", async () => {
    const stop = new AbortController();
    const removed: (readonly string[])[] = [];
    const run: RunProcess = async (_command, args, options) => {
      if (args[0] === "run") {
        stop.abort();
        return options.signal?.aborted === true ? { ok: false, error: "stopped" } : finished(0);
      }
      removed.push(args);
      return finished(0);
    };
    expect(await runSandbox(PODMAN, REQUEST, stoppable(run, stop.signal), { timeoutMs: 600_000 })).toEqual({ ok: false, error: "stopped" });
    expect(removed).toEqual([["rm", "--force", "greenwright-verify-1"]]);
  });

  it("starts nothing for a request the sandbox rules refuse", async () => {
    const { run, calls } = fakeRuntime(finished(0));
    expect(await runSandbox(PODMAN, { ...REQUEST, image: "node:latest" }, run, { timeoutMs: 1000 })).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });

  describe("when the container runtime could not start the sandbox (exit code 125)", () => {
    /** A runtime whose `run` answers with `outcomes` in turn (the last one repeats). */
    function flakyRuntime(outcomes: readonly ProcessOutcome[]) {
      const calls: string[] = [];
      const waits: number[] = [];
      let runs = 0;
      const run: RunProcess = async (_command, args) => {
        calls.push(args[0] === "run" ? "run" : args.join(" "));
        if (args[0] !== "run") return finished(0);
        const outcome = outcomes[Math.min(runs, outcomes.length - 1)]!;
        runs += 1;
        return outcome;
      };
      const sleep = async (ms: number) => {
        waits.push(ms);
      };
      return { run, calls, waits, sleep };
    }

    it("removes what is left under the name and starts it again, twice at most, after 2 and 5 seconds", async () => {
      const world = flakyRuntime([finished(125), finished(125), finished(0)]);
      expect(await runSandbox(PODMAN, REQUEST, world.run, { timeoutMs: 600_000, sleep: world.sleep })).toEqual(finished(0));
      expect(world.calls).toEqual(["run", "rm --force greenwright-verify-1", "run", "rm --force greenwright-verify-1", "run"]);
      expect(world.waits).toEqual([2000, 5000]);

      // After the second retry, the runtime's answer is the outcome.
      const failing = flakyRuntime([finished(125)]);
      expect(await runSandbox(PODMAN, REQUEST, failing.run, { timeoutMs: 600_000, sleep: failing.sleep })).toMatchObject({
        ok: true,
        value: { exitCode: 125 },
      });
      expect(failing.calls.filter((call) => call === "run")).toHaveLength(3);
    });

    it("never starts again a sandbox whose program ran, whatever its exit code", async () => {
      for (const exitCode of [1, 2, 126, 127, 137]) {
        const world = flakyRuntime([finished(exitCode), finished(0)]);
        await runSandbox(PODMAN, REQUEST, world.run, { timeoutMs: 600_000, sleep: world.sleep });
        expect([exitCode, world.calls]).toEqual([exitCode, ["run"]]);
      }
      // A retry still happens for 125, so the rule is about the code.
      const retried = flakyRuntime([finished(125), finished(0)]);
      await runSandbox(PODMAN, REQUEST, retried.run, { timeoutMs: 600_000, sleep: retried.sleep });
      expect(retried.calls.filter((call) => call === "run")).toHaveLength(2);
    });
  });
});
