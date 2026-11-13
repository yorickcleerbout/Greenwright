import { describe, expect, it } from "vitest";
import { tightenMaximum } from "../src/index.js";

describe("tightenMaximum", () => {
  it("keeps the current limit when the layer asks for the same value", () => {
    expect(tightenMaximum(100, 100)).toEqual({ value: 100 });
  });
});