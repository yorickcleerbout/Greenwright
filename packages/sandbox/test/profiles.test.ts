import { describe, expect, it } from "vitest";
import { PROFILES, type ProfileName } from "../src/index.js";

const NAMES = Object.keys(PROFILES) as ProfileName[];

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

  it("lets only the builder change the code, and only the install sandbox change the dependencies", () => {
    expect(NAMES.filter((name) => PROFILES[name].workspace === "read-write")).toEqual(["builder"]);
    expect(NAMES.filter((name) => PROFILES[name].dependencies === "read-write")).toEqual(["install"]);
  });

  it("never gives a sandbox that can reach the internet a copy of the code", () => {
    for (const name of NAMES.filter((candidate) => PROFILES[candidate].network === "egress-proxy")) {
      expect(PROFILES[name].workspace).toBe("none");
    }
  });
});