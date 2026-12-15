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
  /**
   * Absolute host path of the dependencies; needed when the profile mounts
   * them. Next to the code this is the node_modules folder itself, mounted
   * at /workspace/node_modules; for the install, the folder it installs into.
   */
  readonly dependencies?: string;
  /** Absolute host path of an empty folder for results, at /outputs; needed when the profile mounts one. */
  readonly outputs?: string;
  /** The only environment the container gets: nothing is passed from the host. */
  readonly env?: Readonly<Record<string, string>>;
    /**
   * Text handed to the program on stdin: the way to give it something secret
   * or large, since arguments and the environment can be read with
   * `podman inspect`, and Windows limits a command line to 32,767 characters.
   */
  readonly input?: string;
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

const NAME = /^greenwright-[a-z0-9-]{1,48}$/;
const PINNED_IMAGE = /^[a-z0-9]+(?:[._-][a-z0-9]+)*(?::[0-9]+)?(?:\/[a-z0-9]+(?:[._-][a-z0-9]+)*)*@sha256:[0-9a-f]{64}$/;
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/;

/**
 * A host path that is safe inside a --mount option: absolute, made of folder
 * names as people give them (letters in any script, digits, spaces, "~" and
 * the punctuation of ordinary file names), but without commas (which would
 * start a new option, such as ",readonly=false"), "=" signs, double quotes
 * (the runtime reads the option as CSV; an apostrophe, as in O'Brien, is
 * fine), backslashes, colons or control characters, and without "." or ".."
 * segments (checked in isMountSource).
 */
const MOUNT_SOURCE = /^\/(?:[^\0-\x1f\x7f,="\\:/]+\/)*[^\0-\x1f\x7f,="\\:/]+$/u;

/**
 * `mapUserToHost` (Podman only): the sandbox's user, 10001, is the host user
 * outside the container, rather than one of the unused ids rootless Podman
 * maps it to by default. Mounted folders then behave as the user's own: a
 * private folder (mode 700) can be read, and what an install writes can be
 * removed afterwards. Inside, the user is still 10001, without capabilities.
 */
export function containerArgs(request: SandboxRequest, options: { readonly mapUserToHost?: boolean } = {}): ContainerArgs {
  const refused = check(request);
  if (refused !== undefined) {
    return { ok: false, error: refused };
  }
  const profile = PROFILES[request.profile];
  const limits = { ...DEFAULT_LIMITS, ...request.limits };

  const args = [
    // Gone when it stops; never reused.
    "--rm",
    "--name",
    request.name,
    ...hardeningArgs(limits),
    ...(options.mapUserToHost === true ? ["--userns", "keep-id:uid=10001,gid=10001"] : []),
    "--network",
    profile.network === "none" ? "none" : NETWORKS[profile.network],
  ];

  for (const [name, value] of Object.entries(request.env ?? {})) {
    // Always NAME=value: a bare --env NAME would copy the host's value in.
    args.push("--env", `${name}=${value}`);
  }

  // Only a container that is handed input keeps its stdin open.
  if (request.input !== undefined) {
    args.push("--interactive");
  }

  args.push(...mounts(profile.workspace, request.workspace, "/workspace"));
  // Next to the code, the dependencies go where Node.js looks for them. The
  // mount lies inside the read-only workspace, so its folder must exist
  // there beforehand (the runtime cannot create it); the caller sees to that.
  args.push(...mounts(profile.dependencies, request.dependencies, profile.workspace === "none" ? "/deps" : "/workspace/node_modules"));
  args.push(...mounts(profile.outputs, request.outputs, "/outputs"));
  if (profile.workspace !== "none") {
    args.push("--workdir", "/workspace");
  } else if (profile.dependencies !== "none") {
    // The install runs where the manifest is: package managers read the
    // project's settings from the folder they run in, above all Corepack,
    // which takes the pnpm or Yarn version from package.json's
    // "packageManager" there, and otherwise fetches the newest one.
    args.push("--workdir", "/deps");
  }

  return { ok: true, value: [...args, request.image, ...request.command] };
}

/**
 * The hardening every container gets (Section 8.3), sandboxes and proxies
 * alike: an unprivileged user, no capabilities, no privilege escalation, a
 * read-only system with a non-executable /tmp, resource limits, and only
 * images that are already present.
 */
export function hardeningArgs(limits: SandboxLimits): string[] {
  return [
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
  ];
}

/** Whether `image` is pinned by digest (name@sha256:<64 hex digits>). */
export function isPinnedImage(image: string): boolean {
  return PINNED_IMAGE.test(image);
}

/** Whether `path` is a host path that is safe inside a --mount option. */
export function isMountSource(path: string): boolean {
  return MOUNT_SOURCE.test(path) && !/(^|\/)\.{1,2}(\/|$)/.test(path);
}

/** Why the request cannot be run, or undefined if it can. */
function check(request: SandboxRequest): string | undefined {
  if (!Object.hasOwn(PROFILES, request.profile)) {
    return `"${String(request.profile)}" is not a sandbox profile`;
  }
  if (!NAME.test(request.name)) {
    return `"${request.name}" is not a sandbox name (greenwright- and lower-case letters, digits or -)`;
  }
  if (!isPinnedImage(request.image)) {
    return `"${request.image}" is not an image pinned by digest (name@sha256:...)`;
  }
  if (request.command.length === 0) {
    return "a sandbox needs a command to run";
  }

  const profile = PROFILES[request.profile];
  for (const [what, access, source] of [
    ["workspace", profile.workspace, request.workspace],
    ["dependencies", profile.dependencies, request.dependencies],
    ["outputs", profile.outputs, request.outputs],
  ] as const) {
    if (access === "none" && source !== undefined) {
      return `the ${request.profile} profile does not mount the ${what}`;
    }
    if (access !== "none" && (source === undefined || !isMountSource(source))) {
      return `the ${request.profile} profile needs the ${what} as an absolute path without commas, "=" or "." segments`;
    }
  }

  for (const [name, value] of Object.entries(request.env ?? {})) {
    if (!ENV_NAME.test(name)) {
      return `"${name}" is not an environment variable name`;
    }
    if (/[\0\r\n]/.test(value)) {
      return `the value of ${name} contains a line break or NUL`;
    }
  }

  for (const key of ["cpus", "memoryMb", "pids"] as const) {
    const value = request.limits?.[key];
    // "Not within range" on purpose, so that NaN is refused too (Step 5).
    if (value !== undefined && !(Number.isSafeInteger(value) && value > 0 && value <= MAX_LIMITS[key])) {
      return `${key} must be a whole number from 1 to ${MAX_LIMITS[key]}`;
    }
  }
  return undefined;
}

/** The --mount arguments for one directory, or none. */
function mounts(access: MountAccess, source: string | undefined, target: string): string[] {
  if (access === "none" || source === undefined) {
    return [];
  }
  const mode = access === "read-only" ? ",readonly" : "";
  return ["--mount", `type=bind,source=${source},target=${target}${mode}`];
}