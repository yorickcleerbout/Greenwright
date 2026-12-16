import { describe, expect, it } from "vitest";
import { paint, type Styler } from "../src/paint.js";

/** A styler that shows what it was asked: <format>text</>. */
const show: Styler = (format, text) => `<${[format].flat().join("+")}>${text}</>`;

describe("paint", () => {
  it("colours the sign a line starts with, and leaves the rest and unknown lines as they are", () => {
    expect(paint("✓ Model proxy and egress proxy running (rootless podman)", show)).toBe(
      "<green+bold>✓</> Model proxy and egress proxy running (rootless podman)",
    );
    expect(paint("✗ Proxies: the egress proxy did not start", show)).toBe("<red+bold>✗</> Proxies: the egress proxy did not start");
    expect(paint("! The repository's config changed, but cannot be used", show)).toBe("<yellow+bold>!</> The repository's config changed, but cannot be used");
    expect(paint("⚠ budget at 80%", show)).toBe("<yellow+bold>⚠</> budget at 80%");
    expect(paint("↻ GitHub answered 502; trying again in 2s", show)).toBe("<cyan+bold>↻</> GitHub answered 502; trying again in 2s");
    expect(paint("+ picked up: #7 Discount codes", show)).toMatch(/^<green\+bold>\+<\/> picked up: /);
    expect(paint("- no longer labelled", show)).toBe("<gray>-</> no longer labelled");
    expect(paint("Usage:", show)).toBe("Usage:");
    expect(paint("", show)).toBe("");
  });

  it("picks out issue numbers, addresses and an issue's state, and brands the line watch starts with", () => {
    expect(paint("  #6 truncate with a limit of 0 (by yorick) https://github.com/o/r/issues/6 [build]", show)).toBe(
      "  <cyan+bold>#6</> truncate with a limit of 0 (by yorick) <underline+gray>https://github.com/o/r/issues/6</> <cyan>[build]</>",
    );
    expect(paint("↻ #6: took the issue over from Desktop:1:2", show)).toBe("<cyan+bold>↻</> <cyan+bold>#6</>: took the issue over from Desktop:1:2");
    expect(paint('Watching o/r for issues labelled "wright" (Ctrl+C to stop)', show)).toBe(
      '<green+bold>{✓}</> Watching <bold>o/r</> for issues labelled "wright" <gray>(Ctrl+C to stop)</>',
    );
    // An issue title with "#" or brackets in it is the title's: only "#" and digits, and a state in brackets at the end, are picked out.
    expect(paint("  #7 Fix C# [docs] page (by a) [intake]", show)).toBe("  <cyan+bold>#7</> Fix C# [docs] page (by a) <cyan>[intake]</>");
  });

  it("dims the stage of an agent's line, and colours a cycle's phase, a pushed commit and a refused attempt", () => {
    expect(paint('    #6 build: cycle 1 of 10, red: truncate("a", 0) returns ""', show)).toBe(
      '    <cyan+bold>#6</> <gray>build:</> cycle 1 of 10, <red+bold>● red</>: truncate("a", 0) returns ""',
    );
    expect(paint("    #6 build: cycle 1 of 10, green: x", show)).toBe("    <cyan+bold>#6</> <gray>build:</> cycle 1 of 10, <green+bold>● green</>: x");
    expect(paint("    #6 build: cycle 1 of 10, refactor: x", show)).toBe("    <cyan+bold>#6</> <gray>build:</> cycle 1 of 10, <blue+bold>● refactor</>: x");
    expect(paint('    #6 build: pushed d4d29bc: test(red): truncate("a", 0)', show)).toBe(
      '    <cyan+bold>#6</> <gray>build:</> <green>pushed</> <yellow>d4d29bc</>: test(red): truncate("a", 0)',
    );
    expect(paint("    #3 build: attempt 2 refused by the verifier: src/cart.test.js is a test file", show)).toBe(
      "    <cyan+bold>#3</> <gray>build:</> <yellow>attempt 2 refused</> by the verifier: src/cart.test.js is a test file",
    );
    // The same words elsewhere, such as in an issue's title, are left alone.
    expect(paint("  #8 pushed abcdef1: the cycle 1 of 2, red: case (by a) [intake]", show)).toBe(
      "  <cyan+bold>#8</> pushed abcdef1: the cycle 1 of 2, red: case (by a) <cyan>[intake]</>",
    );
  });

  it("colours where an issue went: stopped in red, waiting for a human or done in green, the rest in cyan", () => {
    expect(paint("    #3: build → review → awaiting-pr-approval", show)).toBe(
      "    <cyan+bold>#3</>: <cyan>build</> <gray>→</> <cyan>review</> <gray>→</> <green+bold>awaiting-pr-approval</>",
    );
    expect(paint("    #3: build → failed", show)).toBe("    <cyan+bold>#3</>: <cyan>build</> <gray>→</> <red+bold>failed</>");
    expect(paint("    #1: baseline → blocked", show)).toBe("    <cyan+bold>#1</>: <cyan>baseline</> <gray>→</> <red+bold>blocked</>");
    expect(paint("    #4: review → done", show)).toBe("    <cyan+bold>#4</>: <cyan>review</> <gray>→</> <green+bold>done</>");
    expect(paint("    status comment updated on #4", show)).toBe("    <gray>status comment updated on #4</>");
  });
});
