import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  tightenAllowlist,
  tightenGate,
  tightenLevel,
  tightenMaximum,
  tightenProtectedList,
} from "../src/index.js";

// Short entries from a small alphabet, so generated lists often overlap.
const entry = fc.stringMatching(/^[a-c]{1,2}$/);
const list = fc.array(entry, { maxLength: 6 });

describe("tighten-only properties: a layer never loosens anything", () => {
  it("tightenMaximum never returns more than the current maximum", () => {
    // The current maximum comes from validated host config: any real number,
    // including Infinity for "unlimited". The request can be any double at all,
    // with the special values mixed in often: plain fc.double() produces them
    // only a few times in a thousand, so 100 runs would usually miss them.
    const special = fc.constantFrom(Number.NaN, Infinity, -Infinity, -0);
    fc.assert(
      fc.property(fc.double({ noNaN: true }), fc.oneof(fc.double(), special), (current, requested) => {
        expect(tightenMaximum(current, requested).value <= current).toBe(true);
      }),
    );
  });

  it("tightenGate never switches a gate off", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (current, requested) => {
        expect(tightenGate(current, requested).value).toBe(current || requested);
      }),
    );
  });

  it("tightenAllowlist only ever returns entries the current list allows", () => {
    fc.assert(
      fc.property(list, list, (current, requested) => {
        const { value, ignored = [] } = tightenAllowlist(current, requested);
        expect(value.every((e) => current.includes(e))).toBe(true);
        expect(ignored.every((e) => !current.includes(e))).toBe(true);
        expect([...value, ...ignored].sort()).toEqual([...requested].sort());
      }),
    );
  });

  it("tightenProtectedList keeps every current and every requested entry, once", () => {
    fc.assert(
      fc.property(list, list, (current, requested) => {
        const { value } = tightenProtectedList(current, requested);
        expect([...current, ...requested].every((e) => value.includes(e))).toBe(true);
        expect(new Set(value).size).toBe(value.length);
      }),
    );
  });

  it("tightenLevel never moves to a looser level", () => {
    const levels = ["off", "advisory", "strict"] as const;
    const level = fc.constantFrom(...levels);
    fc.assert(
      fc.property(level, level, (current, requested) => {
        const { value } = tightenLevel(levels, current, requested);
        expect(levels.indexOf(value)).toBeGreaterThanOrEqual(levels.indexOf(current));
      }),
    );
  });
});