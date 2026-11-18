// Sandbox profiles (Section 8.3, ADR-0003): for each kind of agent run, what
// the container may see and reach. The table is the security design itself:
// no profile may both talk to a model and reach the internet.

/** The kinds of sandbox Greenwright runs. */
export type ProfileName = "intake" | "baseline" | "verifier" | "spec-writer" | "planner" | "install" | "builder" | "reviewer";

/** What a sandbox may reach over the network. */
export type NetworkAccess =
  /** Nothing at all: no network interface but loopback. */
  | "none"
  /** Only the model proxy, on an internal network with no route out. */
  | "model-proxy"
  /** Only the egress proxy, which allows a short list of package registries. */
  | "egress-proxy";

/** How a host directory is mounted, if at all. */
export type MountAccess = "none" | "read-only" | "read-write";

/** One profile: the network and the two directories a sandbox can be given. */
export interface Profile {
  readonly network: NetworkAccess;
  /** The repository checkout, at /workspace. */
  readonly workspace: MountAccess;
  /** Installed dependencies, at /deps. */
  readonly dependencies: MountAccess;
}

/**
 * Every profile.
 *
 * Stub: every sandbox is cut off from everything.
 */
export const PROFILES: Readonly<Record<ProfileName, Profile>> = {
  intake: { network: "none", workspace: "none", dependencies: "none" },
  baseline: { network: "none", workspace: "none", dependencies: "none" },
  verifier: { network: "none", workspace: "none", dependencies: "none" },
  "spec-writer": { network: "none", workspace: "none", dependencies: "none" },
  planner: { network: "none", workspace: "none", dependencies: "none" },
  install: { network: "none", workspace: "none", dependencies: "none" },
  builder: { network: "none", workspace: "none", dependencies: "none" },
  reviewer: { network: "none", workspace: "none", dependencies: "none" },
};