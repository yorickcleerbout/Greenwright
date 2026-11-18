// Turns a sandbox request into the arguments of `podman run` (or `docker run`,
// which takes the same ones). Pure: nothing is started here. Every container
// gets the same hardening (Section 8.3); the profile decides the network and
// the mounts. Anything unusual is refused rather than passed on.
import { PROFILES, type MountAccess, type NetworkAccess, type ProfileName } from "./profiles.js";

/** One sandbox to start. */
export interface SandboxRequest {
  readonly profile: ProfileName;
  /** The container's name: "greenwright-" and lower-case letters, digits and "-". */
  readonly name: string;
  /** The image, pinned by digest: "registry/name@sha256:<64 hex digits>". */
  readonly image: string;
  /** The program to run and its arguments. */
  readonly command: readonly string[];
  /** Absolute host path of the checkout; needed when the profile mounts one. */
  readonly workspace?: string;
  /** Absolute host path of the dependency directory; needed when the profile mounts one. */
  readonly dependencies?: string;
  /** The only environment the container gets: nothing is passed from the host. */
  readonly env?: Readonly<Record<string, string>>;
  readonly limits?: Partial<SandboxLimits>;
}

/** Resource limits for one container. */
export interface SandboxLimits {
  readonly cpus: number;
  readonly memoryMb: number;
  readonly pids: number;
}

/** The default limits, and the most a request may ask for. */
export const DEFAULT_LIMITS: SandboxLimits = { cpus: 2, memoryMb: 2048, pids: 512 };
export const MAX_LIMITS: SandboxLimits = { cpus: 8, memoryMb: 16_384, pids: 4096 };

/** The arguments, or why the request was refused. */
export type ContainerArgs = { readonly ok: true; readonly value: readonly string[] } | { readonly ok: false; readonly error: string };

/** The container networks, created by the sandbox manager with --internal (no route out). */
export const NETWORKS: Readonly<Record<Exclude<NetworkAccess, "none">, string>> = {
  "model-proxy": "greenwright-model",
  "egress-proxy": "greenwright-egress",
};

/**
 * The arguments for `podman run`, after the word "run".
 *
 * Stub: refuses every request.
 */
export function containerArgs(_request: SandboxRequest): ContainerArgs {
  return { ok: false, error: "not implemented yet" };
}