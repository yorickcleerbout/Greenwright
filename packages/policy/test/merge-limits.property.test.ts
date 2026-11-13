import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { TDD_ENFORCEMENT, mergeLimits, type Layer, type Limits } from "../src/index.js";

// Generators for every kind of value, with the dangerous special numbers mixed in.
const special = fc.constantFrom(Number.NaN, Infinity, -Infinity, -0);
const anyNumber = fc.oneof(fc.double(), special);
const validNumber = fc.double({ noNaN: true });
const level = fc.constantFrom(...TDD_ENFORCEMENT);
const providers = fc.uniqueArray(fc.constantFrom("anthropic", "openai", "gemini", "mistral"));
const paths = fc.uniqueArray(fc.constantFrom(".github/**", "infra/**", "CODEOWNERS", "migrations/**"));

/** Host limits come from validated host config: complete, and no NaN. */
const hostLimits: fc.Arbitrary<Limits> = fc.record({
  maxTokensPerIssue: validNumber,
  maxCostUsdPerIssue: validNumber,
  maxRuntimeMinutes: validNumber,
  specApproval: fc.boolean(),
  tddEnforce: level,
  allowedProviders: providers,
  protectedPaths: paths,
});

/** A layer may set any subset of the keys, to any value at all. */
const layer: fc.Arbitrary<Layer> = fc.record({
  name: fc.constantFrom("preset", "repo config"),
  limits: fc.record(
    {
      maxTokensPerIssue: anyNumber,
      maxCostUsdPerIssue: anyNumber,
      maxRuntimeMinutes: anyNumber,
      specApproval: fc.boolean(),
      tddEnforce: level,
      allowedProviders: providers,
      protectedPaths: paths,
    },
    { requiredKeys: [] },
  ),
});
const layers = fc.array(layer, { maxLength: 4 });

describe("mergeLimits properties", () => {
  it("never ends up looser than the host, whatever the layers ask for", () => {
    fc.assert(
      fc.property(hostLimits, layers, (host, requested) => {
        const { limits } = mergeLimits(host, requested);

        expect(limits.maxTokensPerIssue <= host.maxTokensPerIssue).toBe(true);
        expect(limits.maxCostUsdPerIssue <= host.maxCostUsdPerIssue).toBe(true);
        expect(limits.maxRuntimeMinutes <= host.maxRuntimeMinutes).toBe(true);
        if (host.specApproval) {
          expect(limits.specApproval).toBe(true);
        }
        expect(TDD_ENFORCEMENT.indexOf(limits.tddEnforce)).toBeGreaterThanOrEqual(
          TDD_ENFORCEMENT.indexOf(host.tddEnforce),
        );
        expect(limits.allowedProviders.every((p) => host.allowedProviders.includes(p))).toBe(true);
        expect(host.protectedPaths.every((p) => limits.protectedPaths.includes(p))).toBe(true);
      }),
    );
  });

  it("gives the same result whether layers are merged together or one at a time", () => {
    fc.assert(
      fc.property(hostLimits, layers, layers, (host, first, second) => {
        const together = mergeLimits(host, [...first, ...second]);
        const firstStep = mergeLimits(host, first);
        const secondStep = mergeLimits(firstStep.limits, second);

        expect(together).toEqual({
          limits: secondStep.limits,
          ignored: [...firstStep.ignored, ...secondStep.ignored],
        });
      }),
    );
  });
});