import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, posix } from "node:path";
import type { ProcessOutcome } from "@greenwright/sandbox";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { findOnPath, runService, type ServiceDeps } from "../src/service.js";

let home: string;
let script: string;
/** The installed bin/greenwright.mjs with every link resolved, as the service names it (on macOS, the temporary folder is itself a link). */
let installed: string;
beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), "greenwright-service-"));
  // An installed Greenwright: the package's bin/greenwright.mjs, reached through npm's link, as on Linux.
  const bin = join(home, "npm", "lib", "node_modules", "greenwright", "bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "greenwright.mjs"), "");
  // Windows refuses links without developer mode; there npm's shim runs the file itself.
  if (process.platform === "win32") {
    script = join(bin, "greenwright.mjs");
  } else {
    await mkdir(join(home, "npm", "bin"), { recursive: true });
    script = join(home, "npm", "bin", "greenwright");
    await symlink(join(bin, "greenwright.mjs"), script);
  }
  installed = await realpath(join(bin, "greenwright.mjs"));
});
afterEach(async () => {
  await rm(home, { recursive: true, force: true });
});

/** The deps of a Linux machine, with a fake program runner that answers `answers[command]` and records what it ran. */
function fakeMachine(overrides: Partial<ServiceDeps> = {}, answers: Record<string, ProcessOutcome> = {}) {
  const printed: string[] = [];
  const ran: string[] = [];
  const deps: ServiceDeps = {
    platform: "linux",
    home,
    env: { PATH: "/usr/bin" },
    print: (line) => printed.push(line),
    node: "/usr/bin/node",
    script,
    user: { name: "yorick", uid: 1000 },
    isRoot: false,
    findProgram: async (name) => (name === "podman" ? "/usr/bin/podman" : undefined),
    run: async (command, args) => {
      ran.push([command, ...args].join(" "));
      return (
        answers[`${command} ${args.join(" ")}`] ??
        answers[command] ?? { ok: true, value: { exitCode: 0, stdout: "", stderr: "", timedOut: false, truncated: false } }
      );
    },
    ...overrides,
  };
  return { deps, printed, ran };
}

/** Where the unit goes: a Linux path, built as on Linux whatever system runs the test. */
const UNIT = () => posix.join(home, ".config", "systemd", "user", "greenwright.service");
const exit = (exitCode: number, stdout = "", stderr = ""): ProcessOutcome => ({
  ok: true,
  value: { exitCode, stdout, stderr, timedOut: false, truncated: false },
});

describe("runService", () => {
  describe("install", () => {
    it("writes the unit for the installed Greenwright, starts it, and says what to do once", async () => {
      const machine = fakeMachine();
      expect(await runService(machine.deps, { action: "install", dryRun: false, startArgs: [] })).toBe(0);

      const unit = await readFile(UNIT(), "utf8");
      // systemd's quoting doubles each backslash: only a Windows path, as when this test runs on Windows, has any.
      const quoted = (path: string) => path.replace(/\\/g, "\\\\");
      expect(unit).toContain(
        `ExecStart="/usr/bin/node" "${quoted(installed)}" "start" "--log" "${quoted(join(home, ".greenwright", "logs", "greenwright.log"))}"`,
      );
      expect(machine.ran).toEqual([
        "systemctl --user daemon-reload",
        "systemctl --user enable --now greenwright.service",
        "systemctl --user restart greenwright.service",
      ]);
      expect(machine.printed).toEqual([
        `✓ Wrote ${UNIT()}`,
        "✓ The service runs greenwright start for every repository in ~/.greenwright/config.yml",
        `  Its log: ${join(home, ".greenwright", "logs", "greenwright.log")}`,
        "  To keep it running while you are logged out, and to start it at boot, run once: loginctl enable-linger yorick",
      ]);
    });

    it("with --dry-run, shows the file and the commands, and writes and runs nothing", async () => {
      const machine = fakeMachine();
      expect(await runService(machine.deps, { action: "install", dryRun: true, startArgs: ["--interval", "30"] })).toBe(0);

      expect(machine.ran).toEqual([]);
      await expect(readFile(UNIT(), "utf8")).rejects.toThrow();
      expect(machine.printed[0]).toBe(`Would write ${UNIT()}:`);
      expect(machine.printed.some((line) => line.includes('"start" "--interval" "30" "--log"'))).toBe(true);
      expect(machine.printed).toContain("Would run: systemctl --user enable --now greenwright.service");
    });

    it("refuses to run as root: the service runs as the account that installs it", async () => {
      const machine = fakeMachine({ isRoot: true });
      expect(await runService(machine.deps, { action: "install", dryRun: false, startArgs: [] })).toBe(1);
      expect(machine.printed).toEqual(["✗ Run greenwright service install as yourself, not as root: the service runs as the account that installs it"]);
      expect(machine.ran).toEqual([]);
    });

    it("refuses to set up anything but the installed Greenwright, such as a development checkout", async () => {
      const machine = fakeMachine({ script: join(home, "Greenwright", "packages", "cli", "src", "main.ts") });
      expect(await runService(machine.deps, { action: "install", dryRun: false, startArgs: [] })).toBe(1);
      expect(machine.printed).toEqual([
        "✗ greenwright service install sets up the installed Greenwright: install it with npm install -g greenwright, then run greenwright service install from it",
      ]);
    });

    it("says when Podman is not on the PATH, and when a step fails, with what it printed", async () => {
      const machine = fakeMachine(
        { findProgram: async () => undefined },
        { "systemctl --user enable --now greenwright.service": exit(1, "", "Failed to connect to bus: No medium found\nmore") },
      );
      expect(await runService(machine.deps, { action: "install", dryRun: false, startArgs: [] })).toBe(1);
      expect(machine.printed).toContain("! Podman is not on your PATH: the service will not find it either");
      expect(machine.printed).toContain("✗ systemctl --user enable --now greenwright.service failed: Failed to connect to bus: No medium found");
    });

    it("on macOS, unloads an earlier agent first, whose failure is expected", async () => {
      const machine = fakeMachine(
        { platform: "darwin", user: { name: "yorick", uid: 501 } },
        { "launchctl bootout gui/501/dev.greenwright.start": exit(3, "", "Boot-out failed: 3: No such process") },
      );
      expect(await runService(machine.deps, { action: "install", dryRun: false, startArgs: [] })).toBe(0);
      expect(machine.ran).toEqual([
        "launchctl bootout gui/501/dev.greenwright.start",
        `launchctl bootstrap gui/501 ${posix.join(home, "Library", "LaunchAgents", "dev.greenwright.start.plist")}`,
      ]);
      expect(await readFile(posix.join(home, "Library", "LaunchAgents", "dev.greenwright.start.plist"), "utf8")).toContain(
        "<string>dev.greenwright.start</string>",
      );
    });

    it("on Windows, registers the task through PowerShell and says when it was run elevated", async () => {
      const machine = fakeMachine(
        { platform: "win32", user: { name: "DESKTOP-1\\yorick", uid: -1 } },
        { "powershell.exe": exit(3, "", "run it as yourself, not as Administrator") },
      );
      expect(await runService(machine.deps, { action: "install", dryRun: false, startArgs: [] })).toBe(1);
      expect(machine.ran).toHaveLength(1);
      expect(machine.ran[0]).toMatch(/^powershell\.exe -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand /);
      expect(machine.printed.at(-1)).toBe("✗ Registering the scheduled task failed: run it as yourself, not as Administrator");
    });
  });

  describe("uninstall", () => {
    it("stops and disables the service, removes its file, and tells systemd", async () => {
      const machine = fakeMachine();
      await runService(machine.deps, { action: "install", dryRun: false, startArgs: [] });
      machine.ran.length = 0;
      machine.printed.length = 0;

      expect(await runService(machine.deps, { action: "uninstall", dryRun: false, startArgs: [] })).toBe(0);
      expect(machine.ran).toEqual(["systemctl --user disable --now greenwright.service", "systemctl --user daemon-reload"]);
      await expect(readFile(UNIT(), "utf8")).rejects.toThrow();
      expect(machine.printed).toEqual([`✓ Removed ${UNIT()}`, "✓ The service is stopped and removed"]);
    });
  });

  describe("status", () => {
    it.each([
      ["linux", exit(3, "inactive\n"), "greenwright.service: inactive"],
      ["linux", exit(0, "active\n"), "greenwright.service: active"],
      // No user session to ask, as under WSL without systemd: what systemd said.
      ["linux", exit(1, "", "Failed to connect to bus: No medium found\nmore"), "greenwright.service: unknown (Failed to connect to bus: No medium found)"],
      ["darwin", exit(0, "gui/501/dev.greenwright.start = {\n\tactive count = 1\n\tstate = running\n}"), "dev.greenwright.start: running"],
      ["darwin", exit(113, "", 'Could not find service "dev.greenwright.start" in domain for port'), "dev.greenwright.start: not loaded"],
      ["win32", exit(0, "running"), "Greenwright (scheduled task): running"],
    ] as const)("on %s, says whether the service runs: %s", async (platform, answer, line) => {
      const machine = fakeMachine({ platform, user: { name: "yorick", uid: 501 } }, { systemctl: answer, launchctl: answer, "powershell.exe": answer });
      expect(await runService(machine.deps, { action: "status", dryRun: false, startArgs: [] })).toBe(0);
      expect(machine.printed[0]).toBe(line);
      expect(machine.printed).toContain(`Its log: ${join(home, ".greenwright", "logs", "greenwright.log")}`);
    });
  });
});

describe("findOnPath", () => {
  it("finds a program in the PATH's folders, in order, and nothing that is not there", async () => {
    const first = join(home, "first");
    const second = join(home, "second");
    await mkdir(first, { recursive: true });
    await mkdir(second, { recursive: true });
    const file = process.platform === "win32" ? "tool.exe" : "tool";
    await writeFile(join(second, file), "", { mode: 0o755 });
    const env = { PATH: [first, second].join(delimiter), PATHEXT: ".COM;.EXE;.BAT;.CMD" };

    expect(await findOnPath("tool", env, process.platform)).toBe(join(second, file));
    expect(await findOnPath("missing", env, process.platform)).toBeUndefined();
    expect(await findOnPath("tool", {}, process.platform)).toBeUndefined();
  });
});
