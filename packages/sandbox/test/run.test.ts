import { describe, expect, it } from "vitest";
import { runSandbox, type ProcessOutcome, type RunProcess, type SandboxRequest } from "../src/index.js";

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

    expect(await runSandbox({ command: "podman", platform: "win32" }, share, run, { timeoutMs: 600_000 })).toMatchObject({ ok: false, error: expect.stringContaining("not on a drive") });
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

  it("starts nothing for a request the sandbox rules refuse", async () => {
    const { run, calls } = fakeRuntime(finished(0));
    expect(await runSandbox(PODMAN, { ...REQUEST, image: "node:latest" }, run, { timeoutMs: 1000 })).toMatchObject({ ok: false });
    expect(calls).toEqual([]);
  });
});