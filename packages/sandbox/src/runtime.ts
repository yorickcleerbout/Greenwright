// Finding the container runtime: Podman (preferred) or Docker, and only when it
// runs rootless (Section 8.3). A runtime that runs as root would make every
// escape from a container an escape to root on this machine.
import type { RunProcess } from "./process.js";

/** The runtime to use: its command, which takes the same `run` arguments either way. */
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

/**
 * Finds a rootless container runtime: Podman if it is installed, otherwise
 * Docker. An installed runtime that is not rootless is refused, not skipped:
 * quietly falling back to another one would hide the problem. Never throws.
 */
export async function detectRuntime(run: RunProcess, _platform: NodeJS.Platform = process.platform): Promise<RuntimeOutcome> {
  const podman = await run("podman", ["info", "--format", "{{.Host.Security.Rootless}}"], { timeoutMs: INFO_TIMEOUT_MS });
  if (podman.ok) {
    if (podman.value.exitCode !== 0) {
      return { ok: false, error: `podman is installed but does not work: ${firstLine(podman.value.stderr)}` };
    }
    return podman.value.stdout.trim() === "true"
      ? { ok: true, value: { command: "podman" } }
      : { ok: false, error: "podman runs as root; Greenwright only uses a rootless runtime (run podman as your own user)" };
  }

  const docker = await run("docker", ["info", "--format", "{{json .SecurityOptions}}"], { timeoutMs: INFO_TIMEOUT_MS });
  if (docker.ok) {
    if (docker.value.exitCode !== 0) {
      return { ok: false, error: `docker is installed but does not work: ${firstLine(docker.value.stderr)}` };
    }
    return docker.value.stdout.includes("name=rootless")
      ? { ok: true, value: { command: "docker" } }
      : { ok: false, error: "docker does not run in rootless mode; Greenwright only uses a rootless runtime" };
  }

  return { ok: false, error: "no container runtime found; install Podman (for example: sudo apt install podman)" };
}

/** The first line of a runtime's error output, enough to recognise the problem. */
function firstLine(text: string): string {
  return text.trim().split("\n")[0] ?? "";
}

/**
 * How the runtime isolates containers, for messages.
 *
 * Stub: describes nothing.
 */
export function describeRuntime(_runtime: Runtime): string {
  return "";
}