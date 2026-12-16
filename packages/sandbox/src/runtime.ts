// Finding the container runtime: Podman (preferred) or Docker, and only one
// that cannot hand root on this machine to a container that escapes (Section
// 8.3, ADR-0015). On Linux that means a rootless runtime. On macOS and
// Windows, containers run inside a Linux virtual machine, which is the wall
// between them and the host; Podman must still be rootless inside it.
import type { RunProcess } from "./process.js";

/** The runtime to use: its command, which takes the same `run` arguments either way. */
export interface Runtime {
  readonly command: "podman" | "docker";
  /** The system Greenwright runs on, which decides how host paths are shared (ADR-0015). Absent: Linux. */
  readonly platform?: NodeJS.Platform;
  /** False only for Docker on macOS, which runs as root inside its virtual machine. Absent: rootless. */
  readonly rootless?: boolean;
}

/** The runtime, or why there is none Greenwright will use. */
export type RuntimeOutcome = { readonly ok: true; readonly value: Runtime } | { readonly ok: false; readonly error: string };

/** Asking a runtime about itself is quick; a hanging one is not usable. */
const INFO_TIMEOUT_MS = 15_000;

/** How to install Podman, per system. */
const INSTALL: Partial<Record<NodeJS.Platform, string>> = {
  darwin: "brew install podman, then podman machine init and podman machine start",
  win32: "winget install RedHat.Podman, then podman machine init and podman machine start",
};

/**
 * Finds a container runtime Greenwright may use: Podman if it is installed,
 * otherwise Docker. An installed runtime that is not acceptable is refused,
 * not skipped: quietly falling back to another one would hide the problem.
 * `platform` is the system Greenwright runs on; tests pass one. Never throws.
 */
export async function detectRuntime(run: RunProcess, platform: NodeJS.Platform = process.platform): Promise<RuntimeOutcome> {
  const inMachine = platform === "darwin" || platform === "win32";

  const podman = await run("podman", ["info", "--format", "{{.Host.Security.Rootless}}"], { timeoutMs: INFO_TIMEOUT_MS });
  if (podman.ok) {
    if (podman.value.exitCode !== 0) {
      const start = inMachine ? " (is its machine running? start it with: podman machine start)" : "";
      return { ok: false, error: `podman is installed but does not work: ${firstLine(podman.value.stderr)}${start}` };
    }
    if (podman.value.stdout.trim() === "true") {
      return { ok: true, value: { command: "podman", platform } };
    }
    return {
      ok: false,
      error: inMachine
        ? "podman runs as root inside its virtual machine; Greenwright only uses a rootless runtime (make it rootless with: podman machine stop, podman machine set --rootful=false, podman machine start)"
        : "podman runs as root; Greenwright only uses a rootless runtime (run podman as your own user)",
    };
  }

  const docker = await run("docker", ["info", "--format", "{{json .SecurityOptions}}"], { timeoutMs: INFO_TIMEOUT_MS });
  if (docker.ok) {
    if (docker.value.exitCode !== 0) {
      return { ok: false, error: `docker is installed but does not work: ${firstLine(docker.value.stderr)}` };
    }
    const rootless = docker.value.stdout.includes("name=rootless");
    if (platform === "win32") {
      // Docker Desktop on Windows shares host paths differently from Podman's
      // machine; until that is built and tested, Windows uses Podman.
      return { ok: false, error: `docker on Windows is not supported yet; install Podman instead (for example: ${INSTALL.win32})` };
    }
    if (platform === "darwin") {
      // On macOS, Docker always runs inside a Linux virtual machine.
      return { ok: true, value: { command: "docker", platform, rootless } };
    }
    return rootless
      ? { ok: true, value: { command: "docker", platform } }
      : { ok: false, error: "docker does not run in rootless mode; Greenwright only uses a rootless runtime" };
  }

  return { ok: false, error: `no container runtime found; install Podman (for example: ${INSTALL[platform] ?? "sudo apt install podman"})` };
}

/** How the runtime isolates containers, for messages: "rootless podman", "rootless podman in a virtual machine". */
export function describeRuntime(runtime: Runtime): string {
  const inMachine = runtime.platform === "darwin" || runtime.platform === "win32";
  return `${runtime.rootless === false ? "" : "rootless "}${runtime.command}${inMachine ? " in a virtual machine" : ""}`;
}

/** The first line of a runtime's error output, enough to recognise the problem. */
function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}
