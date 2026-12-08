import { describe, expect, it } from "vitest";
import { readPlan, renderPlan, type Plan } from "../src/index.js";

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

describe("renderPlan with the base commit", () => {
  it("ends PLAN.md with the commit the plan was written against, so approving the spec approves the base too", () => {
    const base = "a".repeat(40);
    expect(renderPlan(PLAN, base)).toBe(`${renderPlan(PLAN)}\n## Base commit\n\n- ${base}\n`);
  });
});

describe("readPlan", () => {
  it("reads back the test list and the base commit from PLAN.md as renderPlan writes it, and nothing else", () => {
    const base = "b".repeat(40);
    expect(readPlan(renderPlan(PLAN, base))).toEqual({ tests: PLAN.tests, base });
    expect(readPlan(renderPlan({ ...PLAN, tests: [{ name: "a **bold** name (AC9) here", criterion: "AC1", failure: "x" }] }))).toEqual({
      tests: [{ name: "a **bold** name (AC9) here", criterion: "AC1", failure: "x" }],
      base: undefined,
    });

    // Nothing from text renderPlan could not have written.
    expect(readPlan("# Plan\n\nJust build it.\n")).toBeUndefined();
    const plan = renderPlan(PLAN, "c".repeat(40));
    expect(readPlan(plan.replace("1. **", "3. **"))).toBeUndefined();
    expect(readPlan(plan.replace("- cccc", "- main cccc"))).toBeUndefined();
  });
});
