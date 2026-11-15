import { describe, expect, it } from "vitest";
import { renderMarker } from "../src/index.js";

const MARKER = { run: "7f3a9c", issue: 42, step: "spec.r2" };
const TEXT = "<!-- greenwright:v1 run=7f3a9c issue=42 step=spec.r2 -->";

describe("renderMarker", () => {
  it("writes the marker as an HTML comment", () => {
    expect(renderMarker(MARKER)).toEqual({ ok: true, value: TEXT });
  });

  it.each([
    ["a run id that could end the comment", { ...MARKER, run: "x-->y" }],
    ["a step with a space, which could fake another field", { ...MARKER, step: "spec issue=1" }],
    ["a step in upper case", { ...MARKER, step: "SPEC" }],
    ["an issue number of 0", { ...MARKER, issue: 0 }],
    ["a fractional issue number", { ...MARKER, issue: 1.5 }],
  ])("refuses %s", (_description, marker) => {
    expect(renderMarker(marker)).toMatchObject({ ok: false });
  });
});