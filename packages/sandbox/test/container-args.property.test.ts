import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PROFILES, containerArgs, type ProfileName, type SandboxRequest } from "../src/index.js";

const IMAGE = `ghcr.io/greenwright/node@sha256:${"b".repeat(64)}`;
const NAMES = Object.keys(PROFILES) as ProfileName[];

/** Any request at all: valid or not, odd strings everywhere. */
const request: fc.Arbitrary<SandboxRequest> = fc.record({
  profile: fc.constantFrom(...NAMES),
  name: fc.oneof(fc.constant("greenwright-run-1"), fc.string()),
  image: fc.oneof(fc.constant(IMAGE), fc.string()),
  command: fc.array(fc.string(), { minLength: 1, maxLength: 3 }),
  workspace: fc.oneof(fc.constant("/srv/ws"), fc.string()),
  dependencies: fc.oneof(fc.constant("/srv/deps"), fc.string()),
  outputs: fc.oneof(fc.constant("/srv/out"), fc.string()),
  env: fc.dictionary(fc.string({ maxLength: 8 }), fc.string({ maxLength: 8 }), { maxKeys: 3 }),
});

/** Options that would undo the sandbox; none may ever appear. */
const FORBIDDEN = ["--privileged", "--env-file", "--volume", "-v", "--cap-add", "--pid", "--ipc", "--userns", "--device"];

describe("containerArgs properties", () => {
  it("never weakens the sandbox, whatever it is asked", () => {
    fc.assert(
      fc.property(request, (candidate) => {
        const result = containerArgs(candidate);
        if (!result.ok) {
          return;
        }
        const args = result.value;
        const imageAt = args.indexOf(candidate.image);
        const options = args.slice(0, imageAt);
        expect(imageAt).toBeGreaterThan(0);
        expect(options.filter((arg) => FORBIDDEN.includes(arg))).toEqual([]);
        expect(options.filter((arg) => arg.startsWith("--network=") || arg === "host")).toEqual([]);
        // Every --env carries a value; nothing is copied from the host.
        expect(options.filter((arg, index) => options[index - 1] === "--env" && !arg.includes("="))).toEqual([]);
        // No profile is both on the model network and the egress network (ADR-0003).
        const network = options[options.indexOf("--network") + 1];
        expect(["none", "greenwright-model", "greenwright-egress"]).toContain(network);

                // Every mount has exactly its own keys: a path can never add an option.
        for (const mount of options.filter((_arg, index) => options[index - 1] === "--mount")) {
          const keys = mount.split(",").map((part) => part.split("=")[0]);
          expect(keys.slice(0, 3)).toEqual(["type", "source", "target"]);
          expect(keys.slice(3).every((key) => key === "readonly")).toBe(true);
        }
      }),
      { numRuns: 2000 },
    );
  });
});