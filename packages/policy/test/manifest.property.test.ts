import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseManifest } from "../src/index.js";

/** Path pieces that are fine, and pieces that break a path. */
const SEGMENTS = ["src", "cart.js", "..", ".", "", ".git", ".GIT", "GIT~1", "a ", "b.", "c\\d", "e\u200Cf", "g\nh", "/"];

describe("parseManifest properties", () => {
  it("never throws, and every path it accepts stays inside the repository and away from git's own files", () => {
    const path = fc.array(fc.constantFrom(...SEGMENTS), { minLength: 1, maxLength: 5 }).map((segments) => segments.join("/"));
    const file = fc.oneof(
      fc.record({ path: fc.oneof(path, fc.string()), mode: fc.constantFrom("100644", "100755", "120000", "x"), content: fc.string() }),
      fc.record({ path: fc.oneof(path, fc.string()), deleted: fc.constant(true) }),
      fc.anything(),
    );
    const manifest = fc.oneof(
      fc.record({ message: fc.oneof(fc.string(), fc.constant("fix: things")), files: fc.array(file, { maxLength: 4 }) }),
      fc.anything(),
    );
    fc.assert(
      fc.property(manifest, (value) => {
        const parsed = parseManifest(value);
        if (parsed.ok) {
          for (const accepted of parsed.value.files) {
            const segments = accepted.path.split("/");
            expect(accepted.path.startsWith("/")).toBe(false);
            expect(segments.some((segment) => segment === ".." || segment === "." || segment.toLowerCase() === ".git")).toBe(false);
          }
        }
      }),
      { numRuns: 2000 },
    );
  });
});
