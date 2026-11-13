import { describe, expect, it } from "vitest";
import { tightenMaximum } from "../src/index.js";

describe("tightenMaximum", () => {
  it("keeps the current limit when the layer asks for the same value", () => {
    expect(tightenMaximum(100, 100)).toEqual({ value: 100 });
  });

  it("accepts a lower limit", () => {
    expect(tightenMaximum(100, 40)).toEqual({ value: 40 });
  });

   it("ignores a higher limit and reports it", () => {
    expect(tightenMaximum(100, 250)).toEqual({ value: 100, ignored: 250 });
  });
});