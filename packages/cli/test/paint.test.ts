import { describe, expect, it } from "vitest";
import { paint, type Styler } from "../src/paint.js";

/** A styler that shows what it was asked: <format>text</>. */
const show: Styler = (format, text) => `<${[format].flat().join("+")}>${text}</>`;

describe("paint", () => {
  it("colours the sign a line starts with, and leaves the rest and unknown lines as they are", () => {
    expect(paint("✓ Model proxy and egress proxy running (rootless podman)", show)).toBe("<green+bold>✓</> Model proxy and egress proxy running (rootless podman)");
    expect(paint("✗ Proxies: the egress proxy did not start", show)).toBe("<red+bold>✗</> Proxies: the egress proxy did not start");
    expect(paint("! The repository's config changed, but cannot be used", show)).toBe("<yellow+bold>!</> The repository's config changed, but cannot be used");
    expect(paint("⚠ budget at 80%", show)).toBe("<yellow+bold>⚠</> budget at 80%");
    expect(paint("↻ GitHub answered 502; trying again in 2s", show)).toBe("<cyan+bold>↻</> GitHub answered 502; trying again in 2s");
    expect(paint("+ picked up: #7 Discount codes", show)).toMatch(/^<green\+bold>\+<\/> picked up: /);
    expect(paint("- no longer labelled", show)).toBe("<gray>-</> no longer labelled");
    expect(paint("Usage:", show)).toBe("Usage:");
    expect(paint("", show)).toBe("");
  });
});
