import { describe, expect, it } from "vitest";
import { renderPlan, type Plan } from "../src/index.js";

const PLAN: Plan = {
  tests: [
    { name: "SAVE10 takes 10% off the total", criterion: "AC1", failure: "assertion: total equals 45.00 but was 50.00" },
    { name: "a second code is refused", criterion: "AC2", failure: "assertion: expected a RangeError, none was thrown" },
  ],
  files: ["src/cart.js", "test/cart.test.js"],
  risks: ["Rounding of 10% on odd cents."],
  dependencies: [{ name: "left-pad", reason: "Padding the receipt." }],
  exempt: [{ task: "Mention codes in the README.", reason: "Documentation only." }],
  estimate: { tokens: 400_000, minutes: 30 },
};

describe("renderPlan", () => {
  it("writes PLAN.md in one fixed format", () => {
    expect(renderPlan(PLAN)).toBe(
      [
        "# Plan",
        "",
        "## Test list",
        "",
        "Each test is one red-green-refactor cycle, simplest first.",
        "",
        "1. **SAVE10 takes 10% off the total** (AC1)",
        "   Fails first with: assertion: total equals 45.00 but was 50.00",
        "2. **a second code is refused** (AC2)",
        "   Fails first with: assertion: expected a RangeError, none was thrown",
        "",
        "## Test framework bootstrap",
        "",
        "- None.",
        "",
        "## Files likely to change",
        "",
        "- src/cart.js",
        "- test/cart.test.js",
        "",
        "## Risks",
        "",
        "- Rounding of 10% on odd cents.",
        "",
        "## New dependencies",
        "",
        "- left-pad: Padding the receipt.",
        "",
        "## Exempt tasks",
        "",
        "- Mention codes in the README.: Documentation only.",
        "",
        "## Estimate",
        "",
        "- Tokens: 400,000",
        "- Runtime: 30 minutes",
        "",
      ].join("\n"),
    );
  });

  it("says None for empty lists, and shows a bootstrap when there is one", () => {
    const text = renderPlan({ ...PLAN, files: [], risks: [], dependencies: [], exempt: [], bootstrap: { framework: "node:test", reason: "No tests yet." } });
    expect(text).toContain("## Test framework bootstrap\n\n- node:test: No tests yet.\n");
    expect(text).toContain("## Files likely to change\n\n- None.\n\n## Risks\n\n- None.\n\n## New dependencies\n\n- None.\n\n## Exempt tasks\n\n- None.\n");
  });
});