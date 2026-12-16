import { describe, expect, it } from "vitest";
import { PROFILES, type MountAccess, type ProfileName } from "../src/index.js";

const NAMES = Object.keys(PROFILES) as ProfileName[];

/** A profile's outputs folder, typed as any profile's could be. */
const outputsOf = (name: ProfileName): MountAccess => PROFILES[name].outputs;
/** A profile's workspace and dependencies, typed in the same way. */
const workspaceOf = (name: ProfileName): MountAccess => PROFILES[name].workspace;
const dependenciesOf = (name: ProfileName): MountAccess => PROFILES[name].dependencies;

describe("PROFILES", () => {
  it("follows the table in ADR-0003: model access for agents, egress only for installing", () => {
    expect(Object.fromEntries(NAMES.map((name) => [name, PROFILES[name].network]))).toEqual({
      intake: "model-proxy",
      baseline: "none",
      verifier: "none",
      "spec-writer": "model-proxy",
      planner: "model-proxy",
      install: "egress-proxy",
      builder: "model-proxy",
      reviewer: "model-proxy",
    });
  });

  it("lets no sandbox change the code, the builder included (its changes leave as a manifest, ADR-0018), and only the install change the dependencies", () => {
    expect(NAMES.filter((name) => workspaceOf(name) === "read-write")).toEqual([]);
    expect(workspaceOf("builder")).toBe("read-only");
    expect(NAMES.filter((name) => dependenciesOf(name) === "read-write")).toEqual(["install"]);
  });

  it("gives no sandbox that reaches a model the installed dependencies: no agent runs code", () => {
    for (const name of NAMES.filter((candidate) => PROFILES[candidate].network === "model-proxy")) {
      expect(dependenciesOf(name)).toBe("none");
    }
  });

  it("gives a folder for results only to the sandboxes that run tests, which reach no network at all", () => {
    expect(NAMES.filter((name) => outputsOf(name) === "read-write")).toEqual(["baseline", "verifier"]);
    for (const name of NAMES.filter((candidate) => outputsOf(candidate) !== "none")) {
      expect(PROFILES[name].network).toBe("none");
    }
  });

  it("never gives a sandbox that can reach the internet a copy of the code", () => {
    for (const name of NAMES.filter((candidate) => PROFILES[candidate].network === "egress-proxy")) {
      expect(PROFILES[name].workspace).toBe("none");
    }
  });
});
