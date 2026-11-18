// Finding the container runtime: Podman (preferred) or Docker, and only when it
// runs rootless (Section 8.3). A runtime that runs as root would make every
// escape from a container an escape to root on this machine.
import type { RunProcess } from "./process.js";

/** The runtime to use: its command, which takes the same `run` arguments either way. */
export interface Runtime {
  readonly command: "podman" | "docker";
}

/** The runtime, or why there is none Greenwright will use. */
export type RuntimeOutcome = { readonly ok: true; readonly value: Runtime } | { readonly ok: false; readonly error: string };

/**
 * Finds a rootless container runtime.
 *
 * Stub: finds none.
 */
export async function detectRuntime(_run: RunProcess): Promise<RuntimeOutcome> {
  return { ok: false, error: "not implemented yet" };
}