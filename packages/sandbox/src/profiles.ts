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
 * Every profile, as in Section 8.3 of the architecture. `satisfies` makes the
 * compiler check that every profile name has exactly one entry.
 */
export const PROFILES = {
  // Reads the issue text it is given; needs nothing else.
  intake: { network: "model-proxy", workspace: "none", dependencies: "none" },
  // Runs the existing tests: the code and its dependencies, no network at all.
  baseline: { network: "none", workspace: "read-only", dependencies: "read-only" },
  verifier: { network: "none", workspace: "read-only", dependencies: "read-only" },
  "spec-writer": { network: "model-proxy", workspace: "read-only", dependencies: "none" },
  planner: { network: "model-proxy", workspace: "read-only", dependencies: "none" },
  // No agent runs here, and no model can be reached: only the registries.
  install: { network: "egress-proxy", workspace: "none", dependencies: "read-write" },
  // The only profile that may change the code.
  builder: { network: "model-proxy", workspace: "read-write", dependencies: "read-only" },
  reviewer: { network: "model-proxy", workspace: "read-only", dependencies: "none" },
} as const satisfies Record<ProfileName, Profile>;