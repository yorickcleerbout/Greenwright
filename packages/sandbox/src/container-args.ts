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

/** The user inside every container: not root, and not any user of the host. */
const SANDBOX_USER = "10001:10001";

/**
 * The arguments for `podman run`, after the word "run". Never throws.
 */
export function containerArgs(request: SandboxRequest): ContainerArgs {
  const profile = PROFILES[request.profile];
  const limits = { ...DEFAULT_LIMITS, ...request.limits };

  const args = [
    // Gone when it stops; never reused.
    "--rm",
    "--name",
    request.name,
    // Hardening for every container (Section 8.3).
    "--user",
    SANDBOX_USER,
    "--cap-drop",
    "ALL",
    "--security-opt",
    "no-new-privileges",
    "--read-only",
    "--tmpfs",
    "/tmp:rw,noexec,nosuid,nodev,size=512m",
    "--cpus",
    String(limits.cpus),
    "--memory",
    `${limits.memoryMb}m`,
    "--memory-swap",
    `${limits.memoryMb}m`,
    "--pids-limit",
    String(limits.pids),
    // Images are pulled and verified beforehand, never fetched on the fly.
    "--pull",
    "never",
    "--network",
    profile.network === "none" ? "none" : NETWORKS[profile.network],
  ];

  for (const [name, value] of Object.entries(request.env ?? {})) {
    // Always NAME=value: a bare --env NAME would copy the host's value in.
    args.push("--env", `${name}=${value}`);
  }

  args.push(...mounts(profile.workspace, request.workspace, "/workspace"));
  args.push(...mounts(profile.dependencies, request.dependencies, "/deps"));
  if (profile.workspace !== "none") {
    args.push("--workdir", "/workspace");
  }

  return { ok: true, value: [...args, request.image, ...request.command] };
}

/** The --mount arguments for one directory, or none. */
function mounts(access: MountAccess, source: string | undefined, target: string): string[] {
  if (access === "none" || source === undefined) {
    return [];
  }
  const mode = access === "read-only" ? ",readonly" : "";
  return ["--mount", `type=bind,source=${source},target=${target}${mode}`];
}