import { describe, expect, it } from "vitest";
import { describeRuntime, detectRuntime, type ProcessOutcome, type RunProcess } from "../src/index.js";

/** A fake that answers per program: a result, or "not installed". */
function fakeRun(answers: Partial<Record<"podman" | "docker", { exitCode: number; stdout?: string; stderr?: string } | "missing">>) {
  const asked: string[] = [];
  const run: RunProcess = async (command, args) => {
    asked.push(`${command} ${args.join(" ")}`);
    const answer = answers[command as "podman" | "docker"] ?? "missing";
    if (answer === "missing") {
      return { ok: false, error: `could not start ${command}: spawn ${command} ENOENT` } satisfies ProcessOutcome;
    }
    return { ok: true, value: { exitCode: answer.exitCode, stdout: answer.stdout ?? "", stderr: answer.stderr ?? "", timedOut: false, truncated: false } };
  };
  return { run, asked };
}

describe("detectRuntime", () => {
  it("uses rootless Podman", async () => {
    const { run, asked } = fakeRun({ podman: { exitCode: 0, stdout: "true\n" } });
    expect(await detectRuntime(run, "linux")).toEqual({ ok: true, value: { command: "podman", platform: "linux" } });
    expect(asked).toEqual(["podman info --format {{.Host.Security.Rootless}}"]);
  });

  it("uses rootless Docker when Podman is not installed", async () => {
    const { run } = fakeRun({ docker: { exitCode: 0, stdout: '["name=seccomp,profile=builtin","name=rootless","name=cgroupns"]\n' } });
    expect(await detectRuntime(run, "linux")).toEqual({ ok: true, value: { command: "docker", platform: "linux" } });
  });

  it.each([
    ["Podman running as root", { podman: { exitCode: 0, stdout: "false\n" } }, "runs as root"],
    ["Docker running as root", { docker: { exitCode: 0, stdout: '["name=seccomp,profile=builtin"]\n' } }, "rootless mode"],
    ["a Podman that does not work", { podman: { exitCode: 125, stderr: "Error: cannot set up namespace\nmore" } }, "cannot set up namespace"],
    ["no runtime at all", {}, "install Podman"],
  ] as const)("refuses %s", async (_description, answers, reason) => {
    const { run } = fakeRun(answers);
    expect(await detectRuntime(run, "linux")).toEqual({ ok: false, error: expect.stringContaining(reason) });
  });

  it("does not fall back to Docker when Podman is installed but runs as root", async () => {
    const { run, asked } = fakeRun({ podman: { exitCode: 0, stdout: "false\n" }, docker: { exitCode: 0, stdout: '["name=rootless"]' } });
    expect(await detectRuntime(run, "linux")).toMatchObject({ ok: false });
    expect(asked).toHaveLength(1);
  });

  describe("in a virtual machine, on macOS and Windows (ADR-0015)", () => {
    it.each(["darwin", "win32"] as const)("uses rootless Podman in its machine on %s", async (platform) => {
      const { run } = fakeRun({ podman: { exitCode: 0, stdout: "true\n" } });
      expect(await detectRuntime(run, platform)).toEqual({ ok: true, value: { command: "podman", platform } });
    });

    it("refuses a rootful Podman machine, and says how to make it rootless", async () => {
      const { run } = fakeRun({ podman: { exitCode: 0, stdout: "false\n" } });
      expect(await detectRuntime(run, "win32")).toEqual({ ok: false, error: expect.stringContaining("podman machine set --rootful=false") });
    });

    it("says to start the machine when Podman cannot reach it", async () => {
      const { run } = fakeRun({ podman: { exitCode: 125, stderr: "Cannot connect to Podman. Please verify your connection to the Linux system\n" } });
      expect(await detectRuntime(run, "darwin")).toEqual({ ok: false, error: expect.stringContaining("podman machine start") });
    });

    it("uses Docker Desktop on macOS, where Docker always runs inside a virtual machine", async () => {
      const { run } = fakeRun({ docker: { exitCode: 0, stdout: '["name=seccomp,profile=builtin","name=cgroupns"]\n' } });
      expect(await detectRuntime(run, "darwin")).toEqual({ ok: true, value: { command: "docker", platform: "darwin", rootless: false } });
    });

    it("refuses Docker on Windows for now, and points to Podman", async () => {
      const { run } = fakeRun({ docker: { exitCode: 0, stdout: '["name=rootless"]\n' } });
      expect(await detectRuntime(run, "win32")).toEqual({ ok: false, error: expect.stringContaining("podman machine init") });
    });

    it.each([
      ["linux", "sudo apt install podman"],
      ["darwin", "brew install podman, then podman machine init and podman machine start"],
      ["win32", "winget install RedHat.Podman, then podman machine init and podman machine start"],
    ] as const)("says how to install Podman on %s", async (platform, hint) => {
      expect(await detectRuntime(fakeRun({}).run, platform)).toEqual({ ok: false, error: expect.stringContaining(hint) });
    });
  });
});

describe("describeRuntime", () => {
  it.each([
    [{ command: "podman" as const, platform: "linux" as const }, "rootless podman"],
    [{ command: "podman" as const }, "rootless podman"],
    [{ command: "podman" as const, platform: "win32" as const }, "rootless podman in a virtual machine"],
    [{ command: "docker" as const, platform: "darwin" as const, rootless: false }, "docker in a virtual machine"],
  ])("describes %o as %j", (runtime, description) => {
    expect(describeRuntime(runtime)).toBe(description);
  });
});
