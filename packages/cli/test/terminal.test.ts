import { describe, expect, it } from "vitest";
import { printable } from "../src/terminal.js";

describe("printable", () => {
  it("leaves ordinary text alone, including accents and emoji", () => {
    expect(printable("Café: add a discount field 🎉")).toBe("Café: add a discount field 🎉");
  });

  it.each([
    ["a command that clears the screen", "Fix \u001b[2Jbug", "Fix \uFFFD[2Jbug"],
    ["a command that sets the clipboard", "Hi\u001b]52;c;cm0gLXJmIH4=\u0007", "Hi\uFFFD]52;c;cm0gLXJmIH4=\uFFFD"],
    ["a single-byte terminal command (C1)", "a\u009b31mred", "a\uFFFD31mred"],
    ["a newline that would fake another line of output", "Title\n✓ Created App", "Title\uFFFD✓ Created App"],
    ["an invisible direction override", "admin\u202Eexe.txt", "admin\uFFFDexe.txt"],
    ["a carriage return that would overwrite the line", "harmless\rEVIL", "harmless\uFFFDEVIL"],
  ])("neutralises %s", (_description, text, expected) => {
    expect(printable(text)).toBe(expected);
  });

  it("shortens long text, without cutting an emoji in half", () => {
    expect(printable("🎉".repeat(10), 5)).toBe("🎉🎉🎉🎉…");
  });
});
