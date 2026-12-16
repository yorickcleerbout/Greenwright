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
/** One profile: the network and the three directories a sandbox can be given. */
export interface Profile {
  readonly network: NetworkAccess;
  /** The repository checkout, at /workspace. */
  readonly workspace: MountAccess;
  /**
   * Installed dependencies: at /workspace/node_modules when the profile also
   * mounts the code, where Node.js looks for them; at /deps otherwise (the
   * install, which never sees the code).
   */
  readonly dependencies: MountAccess;
  /**
   * An empty folder for results, at /outputs, such as a JUnit report: the
   * only way something written in a test run gets out (ADR-0016).
   */
  readonly outputs: MountAccess;
}

/**
 * Every profile, as in Section 8.3 of the architecture. `satisfies` makes the
 * compiler check that every profile name has exactly one entry.
 */
export const PROFILES = {
  // Reads the issue text it is given; needs nothing else.
  intake: { network: "model-proxy", workspace: "none", dependencies: "none", outputs: "none" },
  // Runs the existing tests: the code and its dependencies, no network at all.
  // Their only writable mount is the outputs folder, for the JUnit report.
  baseline: { network: "none", workspace: "read-only", dependencies: "read-only", outputs: "read-write" },
  verifier: { network: "none", workspace: "read-only", dependencies: "read-only", outputs: "read-write" },
  "spec-writer": { network: "model-proxy", workspace: "read-only", dependencies: "none", outputs: "none" },
  planner: { network: "model-proxy", workspace: "read-only", dependencies: "none", outputs: "none" },
  // No agent runs here, and no model can be reached: only the registries.
  install: { network: "egress-proxy", workspace: "none", dependencies: "read-write", outputs: "none" },
  // Reads the code like the planner. Its changes stay in the agent loop's
  // memory and leave as a commit manifest (ADR-0018): it writes nothing to
  // the host, and runs nothing, so it needs no dependencies. The verifier
  // runs the tests on what it wrote.
  builder: { network: "model-proxy", workspace: "read-only", dependencies: "none", outputs: "none" },
  reviewer: { network: "model-proxy", workspace: "read-only", dependencies: "none", outputs: "none" },
} as const satisfies Record<ProfileName, Profile>;
